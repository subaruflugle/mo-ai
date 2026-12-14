import { useEffect, useMemo, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { createClient } from '@supabase/supabase-js'
import type { Session } from '@supabase/supabase-js'
import { APP_NAME } from './lib/app-config'
import './supabase-mvp.css'

type Message = { role: 'user' | 'assistant'; content: string }

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL as string | undefined
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined
const configReady = Boolean(supabaseUrl && supabaseAnonKey)
const supabase = configReady ? createClient(supabaseUrl!, supabaseAnonKey!) : null

function authEmailFromUsername(username: string) {
  const safeLocalPart = Array.from(username.trim().toLowerCase())
    .map(char => char.charCodeAt(0).toString(16).padStart(2, '0'))
    .join('')
  return `${safeLocalPart}@users.moai.example.com`
}

function formatAuthError(error: unknown) {
  const message = error instanceof Error ? error.message : ''
  const normalized = message.toLowerCase()
  if (normalized.includes('already registered') || normalized.includes('already been registered')) return 'اسم المستخدم مستخدم بالفعل. اختر اسمًا آخر.'
  if (normalized.includes('invalid login credentials') || normalized.includes('invalid email or password')) return 'اسم المستخدم أو كلمة المرور غير صحيحين.'
  if (normalized.includes('password should be at least') || normalized.includes('password is too short')) return 'كلمة المرور قصيرة جدًا. استخدم 8 أحرف على الأقل.'
  if (normalized.includes('rate limit') || normalized.includes('too many requests')) return 'محاولات كثيرة. انتظر قليلًا ثم حاول مرة أخرى.'
  if (normalized.includes('email') && normalized.includes('invalid')) return 'تعذّر قبول بيانات الحساب. تأكد من تحديث التطبيق إلى أحدث نسخة.'
  return 'تعذّر إتمام تسجيل الدخول. تحقّق من الاتصال ثم حاول مرة أخرى.'
}

export default function SupabaseMvpApp() {
  const [session, setSession] = useState<Session | null>(null)
  const [loadingSession, setLoadingSession] = useState(Boolean(supabase))
  const [authMode, setAuthMode] = useState<'signin' | 'signup'>('signup')
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [authBusy, setAuthBusy] = useState(false)
  const [providerKey, setProviderKey] = useState('')
  const [model, setModel] = useState('gpt-4o-mini')
  const [messages, setMessages] = useState<Message[]>([])
  const [prompt, setPrompt] = useState('')
  const [chatBusy, setChatBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [problem, setProblem] = useState('')

  const bottomRef = useRef<HTMLDivElement>(null)
  const chatAvailable = useMemo(() => Boolean(supabase && session && providerKey.trim()), [session, providerKey])

  useEffect(() => {
    bottomRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'end' })
  }, [messages, chatBusy])

  useEffect(() => {
    if (!supabase) return
    let alive = true
    void supabase.auth.getSession().then(({ data, error }) => {
      if (!alive) return
      if (error) setProblem(error.message)
      setSession(data.session)
      setLoadingSession(false)
    })
    const { data: listener } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      setSession(nextSession)
      setProblem('')
      setNotice('')
    })
    return () => {
      alive = false
      listener.subscription.unsubscribe()
    }
  }, [])

  async function handleAuth(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!supabase) return
    const normalizedUsername = username.trim().toLowerCase()
    if (!/^[a-z0-9._-]{3,24}$/.test(normalizedUsername)) {
      setProblem('اسم المستخدم يجب أن يكون من 3 إلى 24 حرفًا، ويحتوي على أحرف إنجليزية أو أرقام أو . _ - فقط.')
      return
    }
    setAuthBusy(true)
    setProblem('')
    setNotice('')
    try {
      if (authMode === 'signup') {
        const { data, error } = await supabase.auth.signUp({ email: authEmailFromUsername(normalizedUsername), password })
        if (error) throw error
        if (!data.session) {
          setNotice('تم تسجيل الطلب، لكن يلزم تعطيل تأكيد البريد الإلكتروني في إعدادات Supabase لأن الحساب يستخدم اسم مستخدم فقط ولا يملك بريدًا فعليًا.')
        } else {
          setNotice('تم إنشاء الحساب وتسجيل الدخول.')
        }
      } else {
        const { error } = await supabase.auth.signInWithPassword({ email: authEmailFromUsername(normalizedUsername), password })
        if (error) throw error
      }
    } catch (error) {
      setProblem(formatAuthError(error))
    } finally {
      setAuthBusy(false)
    }
  }

  async function handleSignOut() {
    if (!supabase) return
    await supabase.auth.signOut()
    setMessages([])
    setProviderKey('')
    setNotice('تم تسجيل الخروج.')
  }

  async function sendMessage(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const content = prompt.trim()
    if (!supabase || !session || !content || !providerKey.trim() || chatBusy) return
    const nextMessages: Message[] = [...messages, { role: 'user', content }]
    setMessages(nextMessages)
    setPrompt('')
    setChatBusy(true)
    setProblem('')
    setNotice('')
    try {
      const { data, error } = await supabase.functions.invoke('mo-ai-chat', {
        body: { messages: nextMessages, model },
        headers: { 'x-provider-key': providerKey.trim() },
      })
      if (error) {
        let detail = error.message
        try {
          const response = (error as { context?: Response }).context
          if (response) {
            const body = await response.clone().json() as { error?: string }
            if (body.error) detail = body.error
          }
        } catch { /* retain the SDK error message */ }
        throw new Error(detail)
      }
      if (!data?.answer || typeof data.answer !== 'string') throw new Error('لم يصل رد صالح من الخادم.')
      setMessages([...nextMessages, { role: 'assistant', content: data.answer }])
    } catch (error) {
      setMessages(nextMessages)
      setProblem(error instanceof Error ? error.message : 'تعذّر إرسال الرسالة.')
    } finally {
      setChatBusy(false)
    }
  }

  if (!configReady) {
    return <main className="mvp-page" dir="rtl"><section className="mvp-card"><h1>{APP_NAME}</h1><p>إعداد Supabase غير مكتمل في نسخة التطبيق. يلزم بناء التطبيق بعنوان المشروع ومفتاحه العام.</p></section></main>
  }

  if (loadingSession) return <main className="mvp-page" dir="rtl"><div className="mvp-loading">جارٍ الاتصال بـ Supabase…</div></main>

  if (!session) {
    return (
      <main className="mvp-page" dir="rtl">
        <section className="mvp-card mvp-auth-card">
          <div className="mvp-brand"><span className="mvp-mark">{Array.from(APP_NAME)[0]}</span><div><h1>{APP_NAME}</h1><p>دردشة أولية بمفتاحك الخاص</p></div></div>
          <div className="mvp-switch" role="tablist" aria-label="نوع الحساب">
            <button type="button" className={authMode === 'signup' ? 'active' : ''} onClick={() => { setAuthMode('signup'); setProblem(''); setNotice('') }}>إنشاء حساب</button>
            <button type="button" className={authMode === 'signin' ? 'active' : ''} onClick={() => { setAuthMode('signin'); setProblem(''); setNotice('') }}>تسجيل الدخول</button>
          </div>
          <form className="mvp-form" onSubmit={handleAuth}>
            <label>اسم المستخدم<input type="text" autoComplete="username" autoCapitalize="none" spellCheck={false} minLength={3} maxLength={24} pattern="[A-Za-z0-9._-]{3,24}" required value={username} onChange={e => setUsername(e.target.value)} placeholder="مثال: mo_user" /></label>
            <label>كلمة المرور<input type="password" autoComplete={authMode === 'signup' ? 'new-password' : 'current-password'} minLength={8} required value={password} onChange={e => setPassword(e.target.value)} placeholder="8 أحرف على الأقل" /></label>
            <button className="mvp-primary" disabled={authBusy}>{authBusy ? 'جارٍ التنفيذ…' : authMode === 'signup' ? 'إنشاء الحساب' : 'دخول'}</button>
          </form>
          <p className="mvp-caption">اسم المستخدم من 3 إلى 24 حرفًا إنجليزيًا أو رقمًا أو . _ - . لا يتوفر استرداد كلمة المرور بالبريد.</p>
          {notice && <div className="mvp-notice">{notice}</div>}
          {problem && <div className="mvp-error">{problem}</div>}
        </section>
      </main>
    )
  }

  return (
    <main className="mvp-page mvp-chat-page" dir="rtl">
      <header className="mvp-topbar">
        <div className="mvp-brand"><span className="mvp-mark">{Array.from(APP_NAME)[0]}</span><div><h1>{APP_NAME}</h1><p>نسخة تجريبية</p></div></div>
        <button className="mvp-quiet" type="button" onClick={() => void handleSignOut()}>تسجيل الخروج</button>
      </header>
      <section className="mvp-keybar">
        <label className="mvp-key-field"><span>مفتاح OpenAI الخاص بك</span><input aria-label="مفتاح OpenAI" type="password" autoComplete="off" spellCheck={false} value={providerKey} onChange={e => setProviderKey(e.target.value)} placeholder="sk-…" /></label>
        <label className="mvp-model-field"><span>النموذج</span><input aria-label="النموذج" value={model} onChange={e => setModel(e.target.value)} /></label>
        <p>المفتاح يبقى في ذاكرة التطبيق ولا يُحفظ في قاعدة البيانات؛ يُرسل عبر اتصال HTTPS لكل طلب فقط.</p>
      </section>
      <section className="mvp-chat-card" aria-label="المحادثة">
        {messages.length === 0 ? (
          <div className="mvp-empty"><span className="mvp-empty-icon">✦</span><h2>أهلًا بك</h2><p>اكتب رسالتك للبدء. تأكد من إدخال مفتاح OpenAI صالح.</p></div>
        ) : (
          <div className="mvp-messages" aria-live="polite">
            {messages.map((message, index) => <article key={`${index}-${message.role}`} className={`mvp-message ${message.role}`}><span>{message.role === 'user' ? 'أنت' : APP_NAME}</span><p>{message.content}</p></article>)}
            {chatBusy && <div className="mvp-thinking">يفكر…</div>}
            <div ref={bottomRef} />
          </div>
        )}
        {problem && <div className="mvp-error mvp-chat-error">{problem}</div>}
        {notice && <div className="mvp-notice mvp-chat-notice">{notice}</div>}
        <form className="mvp-composer" onSubmit={sendMessage}>
          <textarea value={prompt} onChange={e => setPrompt(e.target.value)} placeholder={chatAvailable ? 'اكتب رسالتك…' : 'أدخل مفتاح OpenAI للمتابعة'} rows={2} maxLength={6000} disabled={!chatAvailable || chatBusy} onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); e.currentTarget.form?.requestSubmit() } }} />
          <button className="mvp-send" type="submit" disabled={!chatAvailable || chatBusy || !prompt.trim()} aria-label="إرسال">{chatBusy ? '…' : 'إرسال'}</button>
        </form>
      </section>
      <footer className="mvp-footer">كل مستخدم يستخدم مفتاحه الخاص. لا تضع مفاتيحك في جهاز مشترك.</footer>
    </main>
  )
}
