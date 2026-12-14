import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { APP_NAME } from './lib/app-config'
import './multichat.css'

// Anonymous chat: no account, no keys. Each message is sent to every selected model
// in parallel; answers appear side by side as soon as each model finishes.

interface ModelInfo { id: string; label: string; maker: string }
interface Answer { status: 'loading' | 'done' | 'error'; text?: string; error?: string; ms?: number; retryAt?: number }
interface Turn { id: string; prompt: string; models: string[]; answers: Record<string, Answer> }

const API_URL = ((import.meta.env.VITE_CHAT_API_URL as string | undefined) ?? '').replace(/\/+$/, '')
const STORE_TURNS = 'mc_turns_v1'
const STORE_SELECTED = 'mc_selected_v1'
const STORE_BLOCKED = 'mc_blocked_v1'   // model id -> epoch ms when it should work again ('*' = every model)
const STORE_LAST = 'mc_last_v1'         // previous conversation, kept when a new chat is started

function formatWait(ms: number): string {
  const mins = Math.max(1, Math.ceil(ms / 60000))
  if (mins < 60) return `${mins} دقيقة`
  const h = Math.floor(mins / 60)
  const m = mins % 60
  return m ? `${h} ساعة و${m} دقيقة` : `${h} ساعة`
}
function clockTime(ts: number): string {
  return new Date(ts).toLocaleTimeString('ar-EG', { hour: 'numeric', minute: '2-digit' })
}

function load<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key)
    return raw ? (JSON.parse(raw) as T) : fallback
  } catch { return fallback }
}
function save(key: string, value: unknown) {
  try { localStorage.setItem(key, JSON.stringify(value)) } catch { /* storage unavailable */ }
}

// Wrapper so event handlers read the clock outside of render.
const nowMs = () => Date.now()

function newId() {
  return Math.random().toString(36).slice(2) + Date.now().toString(36)
}

export default function MultiChatApp() {
  const [models, setModels] = useState<ModelInfo[]>([])
  const [modelsError, setModelsError] = useState('')
  const [selected, setSelected] = useState<string[]>(() => load<string[]>(STORE_SELECTED, []))
  const [turns, setTurns] = useState<Turn[]>(() =>
    // A reload can't resume in-flight requests: show them as failed so they can be retried.
    load<Turn[]>(STORE_TURNS, []).map(t => ({
      ...t,
      answers: Object.fromEntries(Object.entries(t.answers).map(([id, a]) => [
        id, a.status === 'loading' ? { status: 'error' as const, error: 'انقطع الطلب. اضغط إعادة المحاولة.' } : a,
      ])),
    })),
  )
  const [prompt, setPrompt] = useState('')
  const [blocked, setBlocked] = useState<Record<string, number>>(() => load<Record<string, number>>(STORE_BLOCKED, {}))
  const [lastChat, setLastChat] = useState<Turn[]>(() => load<Turn[]>(STORE_LAST, []))
  const [now, setNow] = useState(() => nowMs())
  const aborters = useRef<Set<AbortController>>(new Set())
  const turnsRef = useRef(turns)
  const bottomRef = useRef<HTMLDivElement>(null)

  const blockedUntil = useCallback((id: string) => Math.max(blocked[id] ?? 0, blocked['*'] ?? 0), [blocked])
  const activeSelected = useMemo(() => selected.filter(id => blockedUntil(id) <= now), [selected, blockedUntil, now])
  const busy = useMemo(() => turns.some(t => Object.values(t.answers).some(a => a.status === 'loading')), [turns])
  const labelOf = useCallback((id: string) => models.find(m => m.id === id)?.label ?? id.split('/').pop() ?? id, [models])

  const loadModels = useCallback(async () => {
    try {
      const res = await fetch(`${API_URL}/api/models`)
      if (!res.ok) throw new Error(String(res.status))
      const data = await res.json() as { models: ModelInfo[] }
      setModels(data.models)
      setModelsError('')
      setSelected(prev => {
        const valid = prev.filter(id => data.models.some(m => m.id === id))
        return valid.length ? valid : data.models.slice(0, 2).map(m => m.id)
      })
    } catch {
      setModelsError('تعذّر تحميل قائمة النماذج. تحقّق من الاتصال بالإنترنت.')
    }
  }, [])

  useEffect(() => { turnsRef.current = turns }, [turns])
  // Fetch on mount; state is only set after the request resolves.
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { void loadModels() }, [loadModels])
  useEffect(() => { save(STORE_TURNS, turns.slice(-30)) }, [turns])
  useEffect(() => { save(STORE_SELECTED, selected) }, [selected])
  useEffect(() => { save(STORE_BLOCKED, blocked) }, [blocked])
  useEffect(() => { save(STORE_LAST, lastChat) }, [lastChat])
  useEffect(() => {
    const timer = setInterval(() => setNow(nowMs()), 30_000)
    return () => clearInterval(timer)
  }, [])
  useEffect(() => {
    bottomRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'end' })
  }, [turns])
  useEffect(() => {
    const live = aborters.current
    return () => { live.forEach(a => a.abort()) }
  }, [])

  function patchAnswer(turnId: string, modelId: string, answer: Answer) {
    setTurns(prev => prev.map(t => t.id === turnId ? { ...t, answers: { ...t.answers, [modelId]: answer } } : t))
  }

  // Each model only sees its own side of the conversation.
  function historyFor(modelId: string, upToTurnId: string, prompt: string) {
    const messages: Array<{ role: 'user' | 'assistant'; content: string }> = []
    for (const t of turnsRef.current) {
      if (t.id === upToTurnId) break
      const a = t.answers[modelId]
      if (a?.status === 'done' && a.text) {
        messages.push({ role: 'user', content: t.prompt }, { role: 'assistant', content: a.text })
      }
    }
    messages.push({ role: 'user', content: prompt })
    return messages.slice(-16)
  }

  async function ask(turnId: string, modelId: string, text: string) {
    const controller = new AbortController()
    aborters.current.add(controller)
    patchAnswer(turnId, modelId, { status: 'loading' })
    try {
      const res = await fetch(`${API_URL}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: modelId, messages: historyFor(modelId, turnId, text) }),
        signal: controller.signal,
      })
      const data = await res.json().catch(() => ({})) as { answer?: string; error?: string; ms?: number; code?: string; retryAfter?: number }
      if (!res.ok || !data.answer) {
        const wait = Number(data.retryAfter) || res.headers.get('Retry-After') ? Number(data.retryAfter ?? res.headers.get('Retry-After')) || 0 : 0
        const retryAt = wait > 0 ? nowMs() + wait * 1000 : undefined
        // A model that is out of quota / busy is paused until it should work again.
        if (retryAt && (data.code === 'quota' || data.code === 'busy' || data.code === 'rate')) {
          const key = data.code === 'rate' ? '*' : modelId
          setBlocked(prev => ({ ...prev, [key]: retryAt }))
          setNow(nowMs())
        }
        patchAnswer(turnId, modelId, { status: 'error', error: data.error || 'تعذّر الحصول على رد.', retryAt })
        return
      }
      patchAnswer(turnId, modelId, { status: 'done', text: data.answer, ms: data.ms })
    } catch (error) {
      if (controller.signal.aborted) return
      const offline = error instanceof TypeError
      patchAnswer(turnId, modelId, {
        status: 'error',
        error: offline ? 'تعذّر الاتصال. تحقّق من الإنترنت.' : (error instanceof Error ? error.message : 'حدث خطأ.'),
      })
    } finally {
      aborters.current.delete(controller)
    }
  }

  function send(event?: FormEvent) {
    event?.preventDefault()
    const text = prompt.trim()
    const current = nowMs()
    const targets = selected.filter(id => blockedUntil(id) <= current)
    if (!text || targets.length === 0) return
    const turn: Turn = {
      id: newId(),
      prompt: text,
      models: targets,
      answers: Object.fromEntries(targets.map(id => [id, { status: 'loading' } as Answer])),
    }
    turnsRef.current = [...turnsRef.current, turn]
    setTurns(turnsRef.current)
    setPrompt('')
    for (const id of targets) void ask(turn.id, id, text)
  }

  function retry(turn: Turn, modelId: string) {
    void ask(turn.id, modelId, turn.prompt)
  }

  function newChat() {
    aborters.current.forEach(a => a.abort())
    aborters.current.clear()
    // Keep the conversation we are leaving so it can be resumed later.
    const finished = turnsRef.current.filter(t => Object.values(t.answers).some(a => a.status === 'done'))
    if (finished.length) setLastChat(finished)
    turnsRef.current = []
    setTurns([])
  }

  function restoreLast() {
    aborters.current.forEach(a => a.abort())
    aborters.current.clear()
    turnsRef.current = lastChat
    setTurns(lastChat)
    setLastChat([])
  }

  function toggle(id: string) {
    setSelected(prev => prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id])
  }

  if (!API_URL) {
    return <main className="mc-page" dir="rtl"><div className="mc-notice">عنوان خدمة الدردشة غير مضبوط في هذه النسخة (VITE_CHAT_API_URL).</div></main>
  }

  return (
    <main className="mc-page" dir="rtl">
      <header className="mc-top">
        <h1>{APP_NAME}</h1>
        <button type="button" className="mc-ghost" onClick={newChat} disabled={turns.length === 0}>محادثة جديدة</button>
      </header>

      <section className="mc-models" aria-label="النماذج">
        <div className="mc-models-head">
          <span>النماذج ({activeSelected.length})</span>
          <span className="mc-spacer" />
          <button type="button" className="mc-link" onClick={() => setSelected(models.map(m => m.id))} disabled={models.length === 0}>الكل</button>
          <button type="button" className="mc-link" onClick={() => setSelected([])} disabled={selected.length === 0}>مسح</button>
        </div>
        {modelsError ? (
          <div className="mc-notice">{modelsError} <button type="button" className="mc-link" onClick={() => { setModelsError(''); void loadModels() }}>إعادة المحاولة</button></div>
        ) : (
          <div className="mc-chips">
            {models.map(m => {
              const until = blockedUntil(m.id)
              const paused = until > now
              return (
                <button
                  key={m.id}
                  type="button"
                  className={`mc-chip${selected.includes(m.id) && !paused ? ' on' : ''}${paused ? ' paused' : ''}`}
                  aria-pressed={selected.includes(m.id)}
                  disabled={paused}
                  onClick={() => toggle(m.id)}
                >
                  {m.label}
                  <small>{paused ? `متوقف — يعود بعد ${formatWait(until - now)} (${clockTime(until)})` : m.maker}</small>
                </button>
              )
            })}
          </div>
        )}
      </section>

      <section className="mc-thread" aria-live="polite">
        {turns.length === 0 && (
          <div className="mc-empty">
            <h2>اسأل أكثر من نموذج في نفس الوقت</h2>
            <p>اختر نموذجًا أو مجموعة نماذج من الأعلى ثم اكتب سؤالك، وستظهر الإجابات جنبًا إلى جنب للمقارنة.</p>
            {lastChat.length > 0 && (
              <button type="button" className="mc-resume" onClick={restoreLast}>
                متابعة آخر محادثة ({lastChat.length} {lastChat.length === 1 ? 'رسالة' : 'رسائل'})
              </button>
            )}
          </div>
        )}
        {turns.map(turn => (
          <article key={turn.id} className="mc-turn">
            <div className="mc-user">{turn.prompt}</div>
            <div className={`mc-answers${turn.models.length > 1 ? ' multi' : ''}`}>
              {turn.models.map(id => {
                const a = turn.answers[id] ?? { status: 'loading' as const }
                return (
                  <div key={id} className={`mc-answer ${a.status}`}>
                    <div className="mc-answer-head">
                      <strong>{labelOf(id)}</strong>
                      {a.status === 'done' && a.ms != null && <small>{(a.ms / 1000).toFixed(1)}ث</small>}
                    </div>
                    {a.status === 'loading' && <div className="mc-loading"><i /><i /><i /></div>}
                    {a.status === 'error' && (
                      <div className="mc-error">
                        <p>{a.error}</p>
                        {a.retryAt != null && a.retryAt > now && (
                          <p className="mc-retry">سيعمل مجددًا بعد {formatWait(a.retryAt - now)} (الساعة {clockTime(a.retryAt)})</p>
                        )}
                        <button type="button" className="mc-link" onClick={() => retry(turn, id)}>إعادة المحاولة</button>
                      </div>
                    )}
                    {a.status === 'done' && <div className="mc-md"><ReactMarkdown remarkPlugins={[remarkGfm]}>{a.text ?? ''}</ReactMarkdown></div>}
                  </div>
                )
              })}
            </div>
          </article>
        ))}
        <div ref={bottomRef} />
      </section>

      <form className="mc-composer" onSubmit={send}>
        <textarea
          value={prompt}
          onChange={e => setPrompt(e.target.value)}
          placeholder={activeSelected.length ? 'اكتب رسالتك…' : 'اختر نموذجًا واحدًا على الأقل'}
          rows={2}
          maxLength={6000}
          onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send() } }}
        />
        <button type="submit" disabled={!prompt.trim() || activeSelected.length === 0} aria-label="إرسال">{busy ? '…' : 'إرسال'}</button>
      </form>
    </main>
  )
}
