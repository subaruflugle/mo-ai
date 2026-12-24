import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { APP_NAME, GITHUB_REPO } from './lib/app-config'
import { CURRENT_BUILD } from './lib/updater'
import logo from './assets/logo.png'
import type { CfStatus, Answer, Conversation, Draft, GhRepo, GhStatus, GhStep, ModelInfo, Msg, Project, ThemePref, Turn } from './chat/types'
import { clampWords, clockTime, countWords, formatWait, historyMessages, mergePrompt, nextUtcMidnight, pickSynthesizers, sortConversations, titleFrom } from './chat/logic'
import { MAX_MESSAGE_WORDS, STRINGS } from './chat/i18n'
import type { Lang } from './chat/i18n'
import {
  getUid, loadBlocked, loadGh, loadImageSelected, saveGh, saveImageSelected, loadConversations, loadCurrent, loadLang, loadProjects, loadSelected, loadTheme,
  randomId, saveBlocked, saveConversations, saveCurrent, saveLang, saveProjects, saveSelected, saveTheme,
} from './chat/store'
import { CodeBlock, ConfirmDialog, ConvRow, Modal, TextDialog } from './chat/parts'
import AuthScreen from './AuthScreen'
import { authHeaders, currentAccount, getToken, signOutLocal, storeAccount } from './lib/auth'
import CloudflareCard from './CloudflareCard'
import type { Account } from './lib/auth'
import {
  IconArrowUp, IconAsk, IconBulb, IconChat, IconCheck, IconClose, IconCode, IconCopy, IconEdit, IconFolder, IconGear,
  IconImage, IconMenu, IconMic, IconPin, IconPlus, IconSparkle, IconRefresh, IconSearch, IconShare, IconStop, IconTrash, IconWrite,
} from './chat/icons'
import './multichat.css'

// Anonymous chat: no account, no keys. One model answers directly; several selected models
// each write a draft, then the best available model merges them into one final answer.

const API_URL = ((import.meta.env.VITE_CHAT_API_URL as string | undefined) ?? '').replace(/\/+$/, '')

// Wrapper so event handlers read the clock outside of render.
const nowMs = () => Date.now()

// Shrinks a picked photo to a JPEG data URL small enough to send (max 1024px side).
async function readImage(file: File): Promise<string> {
  const url = URL.createObjectURL(file)
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image()
      el.onload = () => resolve(el)
      el.onerror = () => reject(new Error('image'))
      el.src = url
    })
    const scale = Math.min(1, 1024 / Math.max(img.naturalWidth, img.naturalHeight))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(img.naturalWidth * scale))
    canvas.height = Math.max(1, Math.round(img.naturalHeight * scale))
    canvas.getContext('2d')?.drawImage(img, 0, 0, canvas.width, canvas.height)
    return canvas.toDataURL('image/jpeg', 0.8)
  } finally { URL.revokeObjectURL(url) }
}
const blobToBase64 = (blob: Blob) => new Promise<string>((resolve, reject) => {
  const fr = new FileReader()
  fr.onload = () => resolve(String(fr.result).split(',')[1] ?? '')
  fr.onerror = () => reject(new Error('read'))
  fr.readAsDataURL(blob)
})
const MAX_ATTACH = 4
const MAX_REC_SECONDS = 120

const SUGGEST_ICONS = [IconWrite, IconCode, IconBulb, IconAsk]

type GenImage = { id: string; src: string; prompt?: string }

type CallResult =
  | { ok: true; text: string; ms: number; images?: GenImage[] }
  | { ok: false; error: string; code?: string; retryAt?: number }

type View = { kind: 'chat' } | { kind: 'projects' } | { kind: 'project'; id: string }
type Dialog =
  | { t: 'rename'; id: string } | { t: 'delete'; id: string } | { t: 'pick'; id: string }
  | { t: 'newProject'; assign?: string } | { t: 'renameProject'; id: string } | { t: 'deleteProject'; id: string }
  | { t: 'settings' }
  | null

const systemDark = () => (typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: dark)').matches) ?? true

export default function MultiChatApp() {
  const [models, setModels] = useState<ModelInfo[]>([])
  const [dailyLimit, setDailyLimit] = useState(100)
  const [imageModels, setImageModels] = useState<ModelInfo[]>([])
  const [imageSelected, setImageSelected] = useState<string[]>(() => loadImageSelected())
  const [imageLimit, setImageLimit] = useState(20)
  const [modelsError, setModelsError] = useState(false)
  const [selected, setSelected] = useState<string[]>(() => loadSelected())
  const [convs, setConvs] = useState<Conversation[]>(() => loadConversations())
  const [projects, setProjects] = useState<Project[]>(() => loadProjects())
  const [currentId, setCurrentId] = useState<string | null>(() => loadCurrent())
  const [blocked, setBlocked] = useState<Record<string, number>>(() => loadBlocked())
  const [used, setUsed] = useState<Record<string, number>>({})
  const [prompt, setPrompt] = useState('')
  const [drawer, setDrawer] = useState(false)
  const [sheet, setSheet] = useState(false)
  const [view, setView] = useState<View>({ kind: 'chat' })
  const [pendingProject, setPendingProject] = useState<string | null>(null)
  const [menu, setMenu] = useState<{ id: string; x: number; y: number } | null>(null)
  const [dialog, setDialog] = useState<Dialog>(null)
  const [search, setSearch] = useState('')
  const [now, setNow] = useState(() => nowMs())
  const [lang, setLang] = useState<Lang>(() => loadLang())
  const [themePref, setThemePref] = useState<ThemePref>(() => loadTheme())
  const [sysDark, setSysDark] = useState(() => systemDark())
  const [notice, setNotice] = useState('')
  const [attachments, setAttachments] = useState<string[]>([])
  const [imageMode, setImageMode] = useState(false)
  const [account, setAccount] = useState<Account | null>(() => currentAccount())
  const [gh, setGh] = useState(() => loadGh())
  const [ghStatus, setGhStatus] = useState<GhStatus | null>(null)
  const [ghRepos, setGhRepos] = useState<GhRepo[]>([])
  const [ghBusy, setGhBusy] = useState(false)
  const [cfStatus, setCfStatus] = useState<CfStatus | null>(null)
  const [cfBusy, setCfBusy] = useState(false)
  const [scopeNeed, setScopeNeed] = useState<{ provider: 'github' | 'cloudflare'; label: string } | null>(null)
  const ghConnectedRef = useRef(false)
  const [authed, setAuthed] = useState<boolean>(() => !!getToken())
  const [rec, setRec] = useState<'idle' | 'recording' | 'transcribing'>('idle')
  const [recSecs, setRecSecs] = useState(0)
  const fileRef = useRef<HTMLInputElement>(null)
  const recorder = useRef<MediaRecorder | null>(null)
  const recChunks = useRef<Blob[]>([])
  const recTimer = useRef<ReturnType<typeof setInterval> | undefined>(undefined)
  const recDiscard = useRef(false)
  const uid = useMemo(() => getUid(), [])
  const t = STRINGS[lang]
  const copyRef = useRef<(text: string, message?: string) => void>(() => {})
  const mdComponents = useMemo(() => ({
    table: (props: React.ComponentProps<'table'>) => <div className="mc-table"><table {...props} /></div>,
    pre: (props: React.ComponentProps<'pre'>) => <CodeBlock label={t.copyCode} onCopy={code => copyRef.current(code)}>{props.children}</CodeBlock>,
  }), [t])
  const dir = lang === 'ar' ? 'rtl' : 'ltr'
  const theme = themePref === 'system' ? (sysDark ? 'dark' : 'light') : themePref
  const aborters = useRef<Set<AbortController>>(new Set())
  const convsRef = useRef(convs)
  const bottomRef = useRef<HTMLDivElement>(null)
  const taRef = useRef<HTMLTextAreaElement>(null)

  const current = convs.find(c => c.id === currentId) ?? null
  const turns = useMemo(() => current?.turns ?? [], [current])
  const blockedUntil = useCallback((id: string) => Math.max(blocked[id] ?? 0, blocked['*'] ?? 0), [blocked])
  const unlimited = !!account?.admin
  const usable = useCallback((id: string) => blockedUntil(id) <= now && (unlimited || (used['*'] ?? 0) < dailyLimit), [blockedUntil, now, used, dailyLimit, unlimited])
  const activeSelected = useMemo(() => selected.filter(usable), [selected, usable])
  const busy = turns.some(x => x.answer.status === 'loading')
  const labelOf = useCallback((id: string) => models.find(m => m.id === id)?.label ?? imageModels.find(m => m.id === id)?.label ?? id.split('/').pop() ?? id, [models, imageModels])
  const projectOf = (id?: string) => projects.find(p => p.id === id)

  const endSession = useCallback(() => {
    signOutLocal()
    setAccount(null)
    setAuthed(false)
    setUsed({})
  }, [])
  const signedIn = useCallback((user: Account) => {
    storeAccount(user)
    setAccount(user)
    setAuthed(true)
  }, [])

  const loadUsage = useCallback(async () => {
    try {
      const res = await fetch(`${API_URL}/api/usage`, { headers: authHeaders() })
      if (res.status === 401) { endSession(); return }
      if (!res.ok) return
      const data = await res.json() as { limit?: number; used?: Record<string, number>; extra?: { image?: number }; imageUsed?: number }
      if (data.used) setUsed({ ...data.used, ...(typeof data.imageUsed === 'number' ? { '@image': data.imageUsed } : {}) })
      if (data.limit) setDailyLimit(data.limit)
      if (data.extra?.image) setImageLimit(data.extra.image)
    } catch { /* usage is informational */ }
  }, [endSession])

  const loadModels = useCallback(async () => {
    try {
      const res = await fetch(`${API_URL}/api/models`)
      if (!res.ok) throw new Error(String(res.status))
      const data = await res.json() as { models: ModelInfo[]; imageModels?: ModelInfo[]; dailyLimit?: number; imageLimit?: number }
      setModels(data.models)
      const imgs = data.imageModels ?? []
      setImageModels(imgs)
      if (data.imageLimit) setImageLimit(data.imageLimit)
      setImageSelected(prev => {
        const valid = prev.filter(id => imgs.some(m => m.id === id))
        return valid.length ? valid : imgs.slice(0, 1).map(m => m.id)
      })
      if (data.dailyLimit) setDailyLimit(data.dailyLimit)
      setModelsError(false)
      setSelected(prev => {
        const valid = prev.filter(id => data.models.some(m => m.id === id))
        return valid.length ? valid : data.models.slice(0, 1).map(m => m.id)
      })
    } catch {
      setModelsError(true)
    }
  }, [])

  useEffect(() => { convsRef.current = convs }, [convs])
  useEffect(() => {
    copyRef.current = (text, message) => {
      navigator.clipboard.writeText(text).then(() => flash(message ?? t.copied), () => flash(t.copyFailed))
    }
  })
  // Fetch on mount; state is only set after the requests resolve.
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => {
    if (!authed) return
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void loadModels()
    void loadUsage()
  }, [authed, loadModels, loadUsage])
  // A saved session is checked once so an expired one shows the sign-in screen instead of failing sends.
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => {
    if (!getToken()) return
    let alive = true
    void (async () => {
      try {
        const res = await fetch(`${API_URL}/api/auth/me`, { headers: authHeaders() })
        if (res.status === 401) { if (alive) endSession(); return }
        if (!res.ok) return
        const data = await res.json() as { user?: Account }
        if (alive && data.user) signedIn(data.user)
      } catch { /* offline: keep the saved session */ }
    })()
    return () => { alive = false }
  }, [endSession, signedIn])
  useEffect(() => { saveConversations(convs) }, [convs])
  useEffect(() => { saveProjects(projects) }, [projects])
  useEffect(() => { saveCurrent(currentId) }, [currentId])
  useEffect(() => { saveSelected(selected) }, [selected])
  useEffect(() => { saveImageSelected(imageSelected) }, [imageSelected])
  useEffect(() => { saveBlocked(blocked) }, [blocked])
  useEffect(() => { saveTheme(themePref) }, [themePref])
  useEffect(() => { saveLang(lang) }, [lang])
  useEffect(() => { saveGh(gh) }, [gh])
  useEffect(() => { ghConnectedRef.current = !!ghStatus?.connected }, [ghStatus])
  // The server owns the connector state: this is the only way the app learns it, and the whole
  // object is replaced every time so a field can never go stale on its own.
  const refreshGhStatus = useCallback(async (): Promise<GhStatus | null> => {
    try {
      const res = await fetch(`${API_URL}/api/github/status`, { headers: authHeaders() })
      if (!res.ok) return null
      const data = await res.json() as GhStatus
      setGhStatus(data)
      // The repo he picked lives on the server now: a fresh phone picks up where he left off.
      setGh(g => (!g.repo && data.repo ? { ...g, repo: data.repo, branch: data.branch || g.branch } : g))
      return data
    } catch { return null }
  }, [])

  // The Cloudflare connection is server-owned too: the row and the card read the same value.
  const refreshCfStatus = useCallback(async (): Promise<CfStatus | null> => {
    try {
      const res = await fetch(`${API_URL}/api/cloudflare/status`, { headers: authHeaders() })
      if (!res.ok) return null
      const data = await res.json() as CfStatus
      setCfStatus(data)
      return data
    } catch { return null }
  }, [])

  // Coming back from GitHub's consent page, and any change made on the server while the sheet is
  // open: keep asking, and take the answer in both directions (connected and disconnected).
  useEffect(() => {
    if (!authed || !account || dialog?.t !== 'settings') return
    const id = setInterval(() => {
      const was = ghConnectedRef.current
      void refreshGhStatus().then(data => {
        if (data?.connected && !was) flash(t.ghConnectedAs(data.login ?? ''))
      })
      void refreshCfStatus()
    }, 5000)
    return () => clearInterval(id)
  }, [authed, account, dialog, t, refreshGhStatus, refreshCfStatus])

  // Each account has its own GitHub connection: the app only asks whether this one is connected.
  useEffect(() => {
    if (!authed || !account) return
    // eslint-disable-next-line react-hooks/set-state-in-effect -- first read of a server-owned value
    void refreshGhStatus()
    void refreshCfStatus()
  }, [authed, account, refreshGhStatus, refreshCfStatus])
  useEffect(() => {
    const timer = setInterval(() => setNow(nowMs()), 30_000)
    return () => clearInterval(timer)
  }, [])
  useEffect(() => {
    const mq = window.matchMedia?.('(prefers-color-scheme: dark)')
    if (!mq) return
    const onChange = () => setSysDark(mq.matches)
    mq.addEventListener('change', onChange)
    return () => mq.removeEventListener('change', onChange)
  }, [])
  useEffect(() => {
    document.documentElement.dir = dir
    document.documentElement.lang = lang
    document.body.style.background = theme === 'dark' ? '#131314' : '#f8f9fa'
  }, [dir, lang, theme])
  useEffect(() => { bottomRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'end' }) }, [turns])
  useEffect(() => {
    const el = taRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 140)}px`
  }, [prompt])
  useEffect(() => {
    const live = aborters.current
    return () => { live.forEach(a => a.abort()) }
  }, [])

  function patchConv(convId: string, fn: (c: Conversation) => Conversation) {
    setConvs(prev => prev.map(c => c.id === convId ? fn(c) : c))
  }
  function patchTurn(convId: string, turnId: string, fn: (x: Turn) => Turn) {
    patchConv(convId, c => ({ ...c, turns: c.turns.map(x => x.id === turnId ? fn(x) : x) }))
  }
  function setAnswer(convId: string, turnId: string, answer: Answer) {
    patchTurn(convId, turnId, x => ({ ...x, answer }))
  }
  function setDraft(convId: string, turnId: string, modelId: string, draft: Draft) {
    patchTurn(convId, turnId, x => ({ ...x, drafts: { ...x.drafts, [modelId]: draft } }))
  }

  async function callModel(modelId: string, messages: Msg[], turnId: string): Promise<CallResult> {
    const controller = new AbortController()
    aborters.current.add(controller)
    try {
      const res = await fetch(`${API_URL}/api/chat`, {
        method: 'POST',
        headers: authHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ uid, model: modelId, messages, turn: turnId }),
        signal: controller.signal,
      })
      if (res.status === 401) { endSession(); return { ok: false, error: t.sessionExpired, code: 'auth' } }
      const data = await res.json().catch(() => ({})) as {
        answer?: string; error?: string; ms?: number; code?: string; retryAfter?: number; remaining?: number; limit?: number
        images?: GenImage[]
      }
      if (typeof data.remaining === 'number') {
        const limit = data.limit ?? dailyLimit
        setUsed(prev => ({ ...prev, '*': Math.max(0, limit - data.remaining!) }))
      }
      if (!res.ok || !data.answer) {
        const wait = Number(data.retryAfter ?? res.headers.get('Retry-After')) || 0
        const code = data.code
        let retryAt = wait > 0 ? nowMs() + wait * 1000 : undefined
        if (code === 'limit') {
          retryAt ??= nextUtcMidnight(nowMs())
          setUsed(prev => ({ ...prev, '*': dailyLimit }))
        }
        if (retryAt && (code === 'quota' || code === 'busy' || code === 'rate' || code === 'limit')) {
          const key = code === 'rate' ? '*' : modelId
          setBlocked(prev => ({ ...prev, [key]: retryAt! }))
          setNow(nowMs())
        }
        return { ok: false, error: data.error || '—', code, retryAt }
      }
      return { ok: true, text: data.answer, ms: data.ms ?? 0, ...(data.images?.length ? { images: data.images } : {}) }
    } catch (error) {
      if (controller.signal.aborted) return { ok: false, error: '—', code: 'aborted' }
      return { ok: false, error: error instanceof TypeError ? 'No connection' : (error instanceof Error ? error.message : 'Error') }
    } finally {
      aborters.current.delete(controller)
    }
  }

  async function callImage(promptText: string, modelId: string): Promise<{ ok: true; image: string } | { ok: false; error: string; code?: string; retryAt?: number }> {
    const controller = new AbortController()
    aborters.current.add(controller)
    try {
      const res = await fetch(`${API_URL}/api/image`, {
        method: 'POST', headers: authHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ uid, prompt: promptText, model: modelId }), signal: controller.signal,
      })
      if (res.status === 401) { endSession(); return { ok: false, error: t.sessionExpired, code: 'auth' } }
      const data = await res.json().catch(() => ({})) as { image?: string; error?: string; code?: string; retryAfter?: number; remaining?: number; limit?: number }
      if (typeof data.remaining === 'number') {
        const limit = data.limit ?? imageLimit
        setUsed(prev => ({ ...prev, '@image': Math.max(0, limit - data.remaining!) }))
      }
      if (!res.ok || !data.image) {
        const wait = Number(data.retryAfter ?? res.headers.get('Retry-After')) || 0
        return { ok: false, error: data.error || '—', code: data.code, retryAt: wait > 0 ? nowMs() + wait * 1000 : undefined }
      }
      return { ok: true, image: data.image }
    } catch (error) {
      if (controller.signal.aborted) return { ok: false, error: '—', code: 'aborted' }
      return { ok: false, error: error instanceof TypeError ? 'No connection' : (error instanceof Error ? error.message : 'Error') }
    } finally {
      aborters.current.delete(controller)
    }
  }

  // The GitHub connector: the Worker runs the tool loop (list/read/write) and returns the steps it took.
  async function callGithub(instruction: string, modelId: string, repo: string, branch: string, turnId: string): Promise<CallResult & { steps?: GhStep[]; pending?: { id: string; tool: string; title: string; detail: string } }> {
    const controller = new AbortController()
    aborters.current.add(controller)
    try {
      const res = await fetch(`${API_URL}/api/github/agent`, {
        method: 'POST', headers: authHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ uid, model: modelId, repo, branch, instruction, turn: turnId }), signal: controller.signal,
      })
      if (res.status === 401) { endSession(); return { ok: false, error: t.sessionExpired, code: 'auth' } }
      const data = await res.json().catch(() => ({})) as {
        answer?: string; steps?: GhStep[]; error?: string; code?: string; retryAfter?: number; ms?: number; remaining?: number; limit?: number; reconnect?: boolean
        needScope?: { id?: string; label?: string } | null
        pending?: { id: string; tool: string; title: string; detail: string }
      }
      if (data.needScope?.label) setScopeNeed({ provider: 'github', label: data.needScope.label })
      if (data.code === 'nogithub') setGhStatus(prev => ({ ...(prev ?? { connected: false }), connected: false }))
      else if (data.reconnect) setGhStatus(prev => ({ ...(prev ?? { connected: true }), connected: true, needsReconnect: true }))
      if (typeof data.remaining === 'number') {
        const limit = data.limit ?? dailyLimit
        setUsed(prev => ({ ...prev, '*': Math.max(0, limit - data.remaining!) }))
      }
      if (!res.ok || !data.answer) {
        const wait = Number(data.retryAfter ?? res.headers.get('Retry-After')) || 0
        return { ok: false, error: data.error || '—', code: data.code, retryAt: wait > 0 ? nowMs() + wait * 1000 : undefined }
      }
      return {
        ok: true, text: data.answer, ms: data.ms ?? 0,
        steps: Array.isArray(data.steps) ? data.steps : [],
        ...(data.pending ? { pending: data.pending } : {}),
      }
    } catch (error) {
      if (controller.signal.aborted) return { ok: false, error: '—', code: 'aborted' }
      return { ok: false, error: error instanceof TypeError ? 'No connection' : (error instanceof Error ? error.message : 'Error') }
    } finally {
      aborters.current.delete(controller)
    }
  }

  async function runTurn(convId: string, turn: Turn, history: Msg[]) {
    const question: Msg = { role: 'user', content: turn.prompt, ...(turn.images?.length ? { images: turn.images } : {}) }
    const targets = turn.models

    if (turn.kind === 'image') {
      setAnswer(convId, turn.id, { status: 'loading', phase: 'drafting' })
      const results = await Promise.all(targets.map(async id => ({ id, r: await callImage(turn.prompt, id) })))
      if (results.some(x => !x.r.ok && (x.r as { code?: string }).code === 'aborted')) return
      const images = results.flatMap(x => (x.r.ok ? [{ id: x.id, src: x.r.image }] : []))
      if (images.length) { setAnswer(convId, turn.id, { status: 'done', images, text: '' }); return }
      const first = results.find(x => !x.r.ok)?.r as { error: string; retryAt?: number } | undefined
      setAnswer(convId, turn.id, { status: 'error', error: first?.error ?? '—', retryAt: first?.retryAt })
      return
    }

    if (turn.gh) {
      setAnswer(convId, turn.id, { status: 'loading', phase: 'drafting' })
      const id = targets[0]
      const r = await callGithub(turn.prompt, id, turn.repo || gh.repo || GITHUB_REPO, gh.branch || 'main', turn.id)
      if (r.ok) setAnswer(convId, turn.id, { status: 'done', text: r.text, by: [id], steps: r.steps ?? [], ...(r.pending ? { pending: r.pending } : {}) })
      else if (r.code !== 'aborted') setAnswer(convId, turn.id, { status: 'error', error: r.error, retryAt: r.retryAt })
      return
    }

    if (targets.length === 1) {
      const id = targets[0]
      setAnswer(convId, turn.id, { status: 'loading', phase: 'drafting' })
      const r = await callModel(id, [...history, question], turn.id)
      if (r.ok) setAnswer(convId, turn.id, { status: 'done', text: r.text, by: [id], ...(r.images?.length ? { images: r.images } : {}) })
      else if (r.code !== 'aborted') setAnswer(convId, turn.id, { status: 'error', error: r.error, retryAt: r.retryAt })
      return
    }

    setAnswer(convId, turn.id, { status: 'loading', phase: 'drafting' })
    const results = await Promise.all(targets.map(async id => {
      setDraft(convId, turn.id, id, { status: 'loading' })
      const r = await callModel(id, [...history, question], turn.id)
      if (r.ok) setDraft(convId, turn.id, id, { status: 'done', text: r.text, ms: r.ms })
      else setDraft(convId, turn.id, id, { status: 'error', error: r.error, retryAt: r.retryAt })
      return { id, r }
    }))
    if (results.some(x => !x.r.ok && (x.r as { code?: string }).code === 'aborted')) return

    const good = results.filter((x): x is { id: string; r: Extract<CallResult, { ok: true }> } => x.r.ok)
    if (good.length === 0) {
      const first = results.find(x => !x.r.ok)?.r as Extract<CallResult, { ok: false }> | undefined
      setAnswer(convId, turn.id, { status: 'error', error: first?.error ?? '—', retryAt: first?.retryAt })
      return
    }
    // A picture drawn by any of the models belongs to the turn's answer.
    const drawn = good.flatMap(g => g.r.images ?? [])
    if (good.length === 1) {
      setAnswer(convId, turn.id, { status: 'done', text: good[0].r.text, by: [good[0].id], ...(drawn.length ? { images: drawn } : {}) })
      return
    }

    setAnswer(convId, turn.id, { status: 'loading', phase: 'merging' })
    const merge: Msg = { role: 'user', content: mergePrompt(turn.prompt, good.map(g => g.r.text), good.map(g => labelOf(g.id))) }
    for (const cand of pickSynthesizers(good.map(g => g.id))) {
      const r = await callModel(cand, [merge], turn.id)
      if (r.ok) {
        const all = drawn.concat(r.images ?? [])
        setAnswer(convId, turn.id, { status: 'done', text: r.text, mergedBy: cand, by: good.map(g => g.id), ...(all.length ? { images: all } : {}) })
        return
      }
      if (r.code === 'aborted') return
    }
    // Every merge attempt failed: fall back to the best single draft.
    const order = pickSynthesizers(good.map(g => g.id))
    const best = good.find(g => g.id === order[0]) ?? good[0]
    setAnswer(convId, turn.id, { status: 'done', text: best.r.text, by: [best.id], ...(drawn.length ? { images: drawn } : {}) })
  }

  function startTurn(convId: string, text: string, targets: string[], existing?: Turn, extra?: Pick<Turn, 'images' | 'kind'>) {
    const conv = convsRef.current.find(c => c.id === convId)
    const before = existing ? (conv?.turns ?? []).slice(0, (conv?.turns ?? []).findIndex(x => x.id === existing.id)) : (conv?.turns ?? [])
    const history = historyMessages(before)
    const turn: Turn = existing
      ? { ...existing, models: targets, drafts: {}, answer: { status: 'loading', phase: 'drafting' } }
      : { id: randomId(), prompt: text, models: targets, drafts: {}, answer: { status: 'loading', phase: 'drafting' }, ...extra }
    patchConv(convId, c => ({
      ...c,
      updatedAt: nowMs(),
      turns: existing ? c.turns.map(x => x.id === turn.id ? turn : x) : [...c.turns, turn],
    }))
    void runTurn(convId, turn, history)
  }

  function send(event?: FormEvent, override?: string) {
    event?.preventDefault()
    const text = clampWords((override ?? prompt).trim(), MAX_MESSAGE_WORDS)
    const images = override === undefined ? attachments : []
    const isImage = imageMode && override === undefined
    let targets = selected.filter(id => blockedUntil(id) <= nowMs() && (used[id] ?? 0) < dailyLimit)
    if (isImage) targets = imageSelected
    if (!text || targets.length === 0 || busy) return
    // The GitHub connector runs with one model: it is the one that drives the tool loop.
    const useGh = gh.on && !!ghStatus?.connected && !isImage && images.length === 0
    if (useGh) targets = targets.slice(0, 1)
    if (images.length && !isImage) {
      const seeing = targets.filter(id => models.find(m => m.id === id)?.vision)
      if (seeing.length === 0) { flash(t.needVision); return }
      const blind = targets.filter(id => !seeing.includes(id))
      if (blind.length) flash(t.noVisionSkipped(blind.map(labelOf).join(', ')))
      targets = seeing
    }
    const skipped = selected.filter(id => !targets.includes(id) && !(images.length && !isImage))
    if (skipped.length && !isImage) flash(t.skipped(skipped.map(labelOf).join(', ')))
    let convId = currentId
    if (!convId || !convsRef.current.some(c => c.id === convId)) {
      convId = randomId()
      const fresh: Conversation = {
        id: convId, title: titleFrom(text), pinned: false, updatedAt: nowMs(), turns: [],
        ...(pendingProject ? { projectId: pendingProject } : {}),
      }
      convsRef.current = [fresh, ...convsRef.current]
      setConvs(convsRef.current)
      setCurrentId(convId)
    }
    setPendingProject(null)
    if (override === undefined) { setPrompt(''); setAttachments([]) }
    startTurn(convId, text, targets, undefined, {
      ...(images.length && !isImage ? { images } : {}),
      ...(isImage ? { kind: 'image' as const } : {}),
      ...(useGh ? { gh: true, repo: gh.repo || GITHUB_REPO } : {}),
    })
  }

  function retry(turn: Turn) {
    if (!current || busy) return
    // Never swap in a different model: retry only with the models this turn was asked of.
    const use = turn.kind === 'image' ? turn.models : turn.models.filter(usable)
    if (use.length === 0) { flash(t.modelPaused); return }
    startTurn(current.id, turn.prompt, use, turn)
  }

  function stopAll() {
    aborters.current.forEach(a => a.abort())
    aborters.current.clear()
    // Aborted requests never write their result, so close any turn still marked as loading.
    setConvs(prev => prev.some(c => c.turns.some(x => x.answer.status === 'loading'))
      ? prev.map(c => ({ ...c, turns: c.turns.map(x => x.answer.status === 'loading'
          ? { ...x, answer: { status: 'error', error: t.stopped } as Answer }
          : x) }))
      : prev)
  }
  function newChat(projectId: string | null = null) {
    stopAll()
    setCurrentId(null)
    setPendingProject(projectId)
    setView({ kind: 'chat' })
    setDrawer(false)
  }
  function openConv(id: string) {
    stopAll()
    setCurrentId(id)
    setView({ kind: 'chat' })
    setDrawer(false)
  }
  function removeConv(id: string) {
    setConvs(prev => prev.filter(c => c.id !== id))
    if (id === currentId) setCurrentId(null)
    setDialog(null)
  }
  function createProject(name: string, assign?: string) {
    const p: Project = { id: randomId(), name, createdAt: nowMs() }
    setProjects(prev => [p, ...prev])
    if (assign) patchConv(assign, c => ({ ...c, projectId: p.id }))
    setDialog(null)
  }
  function removeProject(id: string) {
    setProjects(prev => prev.filter(p => p.id !== id))
    setConvs(prev => prev.map(c => c.projectId === id ? { ...c, projectId: undefined } : c))
    if (pendingProject === id) setPendingProject(null)
    setView({ kind: 'projects' })
    setDialog(null)
  }
  function toggleModel(id: string) {
    setSelected(prev => prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id])
  }
  async function connectOauth() {
    if (ghBusy) return
    setGhBusy(true)
    try {
      const res = await fetch(`${API_URL}/api/github/start`, { method: 'POST', headers: authHeaders() })
      const data = await res.json().catch(() => ({})) as { url?: string; error?: string }
      if (!res.ok || !data.url) { flash(data.error || t.ghSaveFailed); return }
      // Same WebView: GitHub asks for consent, then our callback page says to come back.
      window.location.href = data.url
    } catch { flash(t.ghSaveFailed) } finally { setGhBusy(false) }
  }
  // Saving the pick is what makes it survive the next app launch.
  async function saveGhRepo(repo: string, branch: string) {
    if (!repo) return
    try {
      await fetch(`${API_URL}/api/github/repo`, {
        method: 'POST', headers: authHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ repo, branch }),
      })
    } catch { /* the picker still works for this session */ }
  }

  async function connectCf() {
    if (cfBusy) return
    setCfBusy(true)
    try {
      const res = await fetch(`${API_URL}/api/cloudflare/start`, { method: 'POST', headers: authHeaders() })
      const data = await res.json().catch(() => ({})) as { url?: string; error?: string }
      if (!res.ok || !data.url) { flash(data.error || t.ghSaveFailed); return }
      window.location.href = data.url
    } catch { flash(t.ghSaveFailed) } finally { setCfBusy(false) }
  }

  async function disconnectGh() {
    if (ghBusy) return
    setGhBusy(true)
    try {
      const res = await fetch(`${API_URL}/api/github/token`, { method: 'DELETE', headers: authHeaders() })
      const data = await res.json().catch(() => ({})) as { connected?: boolean; error?: string }
      if (!res.ok) { flash(data.error || t.ghSaveFailed); return }
      // The server answers with what it actually has stored; trust that, not the tap.
      if (data.connected !== false) { setGhStatus(prev => ({ ...(prev ?? { connected: true }), connected: true })); flash(t.ghSaveFailed); return }
      setGhStatus(prev => ({ ...(prev ?? { connected: false }), connected: false, needsReconnect: false, login: '' }))
      setGh(g => ({ ...g, on: false }))
      setGhRepos([])
      flash(t.ghRemoved)
      // Settle on what the server now says, rather than on our own guess.
      void refreshGhStatus()
    } catch { flash(t.ghSaveFailed) } finally { setGhBusy(false) }
  }
  async function resolvePending(convId: string, turn: Turn, approve: boolean) {
    const p = turn.answer.pending
    if (!p || busy) return
    patchTurn(convId, turn.id, x => ({ ...x, answer: { status: 'loading', phase: 'drafting' } }))
    try {
      const res = await fetch(`${API_URL}/api/github/confirm`, {
        method: 'POST', headers: authHeaders({ 'Content-Type': 'application/json' }), body: JSON.stringify({ id: p.id, approve: approve }),
      })
      const data = await res.json().catch(() => ({})) as { answer?: string; steps?: GhStep[]; error?: string; reconnect?: boolean; needScope?: { id?: string; label?: string } | null }
      if (data.reconnect) setGhStatus(prev => ({ ...(prev ?? { connected: true }), connected: true, needsReconnect: true }))
      if (data.needScope?.label) setScopeNeed({ provider: 'github', label: data.needScope.label })
      if (!res.ok || !data.answer) {
        patchTurn(convId, turn.id, x => ({ ...x, answer: { status: 'error', error: data.error || t.ghSaveFailed } }))
        return
      }
      patchTurn(convId, turn.id, x => ({ ...x, answer: { status: 'done', text: data.answer, steps: data.steps ?? [], by: x.answer.by } }))
    } catch {
      patchTurn(convId, turn.id, x => ({ ...x, answer: { status: 'error', error: t.ghSaveFailed } }))
    }
  }

  async function loadRepos() {
    if (ghBusy) return
    setGhBusy(true)
    try {
      const res = await fetch(`${API_URL}/api/github/repos`, { headers: authHeaders() })
      const data = await res.json().catch(() => ({})) as { repos?: GhRepo[]; error?: string }
      if (!res.ok) { flash(data.error || t.ghReposFailed); return }
      const list = Array.isArray(data.repos) ? data.repos : []
      setGhRepos(list)
      if (list.length === 0) flash(t.ghReposEmpty)
    } catch { flash(t.ghReposFailed) } finally { setGhBusy(false) }
  }
  async function signOut() {
    try { await fetch(`${API_URL}/api/auth/logout`, { method: 'POST', headers: authHeaders() }) } catch { /* best effort */ }
    setDialog(null)
    endSession()
  }
  function flash(message: string) {
    setNotice(message)
    setTimeout(() => setNotice(''), 1800)
  }
  async function copyText(text: string, message = t.copied) {
    try { await navigator.clipboard.writeText(text); flash(message) } catch { flash(t.copyFailed) }
  }
  async function shareText(text: string) {
    if (typeof navigator.share === 'function') {
      try { await navigator.share({ text }); return } catch { /* cancelled: fall back to copy */ }
    }
    await copyText(text, t.copiedShare)
  }

  async function addFiles(list: FileList | null) {
    if (!list?.length) return
    const room = MAX_ATTACH - attachments.length
    const picked = [...list].filter(f => f.type.startsWith('image/')).slice(0, Math.max(0, room))
    try {
      const urls = await Promise.all(picked.map(readImage))
      setAttachments(prev => [...prev, ...urls].slice(0, MAX_ATTACH))
    } catch { flash(t.copyFailed) }
    if (fileRef.current) fileRef.current.value = ''
  }

  function endRecording() {
    clearInterval(recTimer.current)
    recTimer.current = undefined
  }
  async function startRecording() {
    if (rec !== 'idle' || busy) return
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      const mr = new MediaRecorder(stream, { audioBitsPerSecond: 32000 })
      recChunks.current = []
      recDiscard.current = false
      mr.ondataavailable = e => { if (e.data.size) recChunks.current.push(e.data) }
      mr.onstop = () => {
        stream.getTracks().forEach(tr => tr.stop())
        endRecording()
        if (recDiscard.current) { setRec('idle'); return }
        void transcribe(new Blob(recChunks.current, { type: mr.mimeType || 'audio/webm' }))
      }
      recorder.current = mr
      mr.start()
      setRecSecs(0)
      setRec('recording')
      recTimer.current = setInterval(() => {
        setRecSecs(x => {
          if (x + 1 >= MAX_REC_SECONDS) recorder.current?.stop()
          return x + 1
        })
      }, 1000)
    } catch { flash(t.micDenied) }
  }
  function stopRecording(discard: boolean) {
    recDiscard.current = discard
    if (recorder.current?.state === 'recording') recorder.current.stop()
    else { endRecording(); setRec('idle') }
  }
  async function transcribe(blob: Blob) {
    setRec('transcribing')
    try {
      const audio = await blobToBase64(blob)
      const res = await fetch(`${API_URL}/api/transcribe`, {
        method: 'POST', headers: authHeaders({ 'Content-Type': 'application/json' }), body: JSON.stringify({ uid, audio, lang }),
      })
      const data = await res.json().catch(() => ({})) as { text?: string; error?: string }
      if (!res.ok || !data.text) { flash(data.error || t.micFailed); return }
      setPrompt(prev => clampWords(prev ? `${prev} ${data.text}` : data.text!, MAX_MESSAGE_WORDS))
      taRef.current?.focus()
    } catch { flash(t.micFailed) } finally { setRec('idle') }
  }
  useEffect(() => () => { clearInterval(recTimer.current); recorder.current?.stream.getTracks().forEach(tr => tr.stop()) }, [])

  const wordCount = countWords(prompt)
  const ghOn = gh.on && !!ghStatus?.connected && !imageMode
  // The row shows the account and the repo that stays picked.
  const ghRowLine = ghStatus?.connected
    ? [ghStatus.login ? '@' + ghStatus.login : '', gh.repo].filter(Boolean).join(' · ')
    : t.ghNotConnected
  const selectableIds = models.filter(m => usable(m.id)).map(m => m.id)
  const allSelected = selectableIds.length > 0 && selectableIds.every(id => selected.includes(id))
  const imageChip = imageSelected.length === 0 ? t.pickModel : imageSelected.length === 1 ? labelOf(imageSelected[0]) : `${labelOf(imageSelected[0])} +${imageSelected.length - 1}`
  const chipLabel = imageMode ? imageChip : activeSelected.length === 0
    ? t.pickModel
    : activeSelected.length === 1
      ? labelOf(activeSelected[0])
      : allSelected && activeSelected.length === models.length
        ? t.allModelsN(activeSelected.length)
        : `${labelOf(activeSelected[0])} +${activeSelected.length - 1}`

  const needle = search.trim().toLowerCase()
  const groups = sortConversations(convs.filter(c => !needle || c.title.toLowerCase().includes(needle)))
  const menuConv = menu ? convs.find(c => c.id === menu.id) : undefined
  const projectView = view.kind === 'project' ? projectOf(view.id) : undefined
  const title = view.kind === 'projects' ? t.projects : view.kind === 'project' ? (projectView?.name ?? t.projects) : (current?.title ?? '')

  if (!API_URL) {
    return <main className="mc-page" dir={dir} data-theme={theme}><div className="mc-notice">{t.apiMissing}</div></main>
  }

  if (!authed) {
    return (
      <main className="mc-page mc-auth-page" dir={dir} lang={lang} data-theme={theme}>
        <AuthScreen lang={lang} onSignedIn={signedIn} />
      </main>
    )
  }

  const row = (c: Conversation) => (
    <ConvRow key={c.id} conv={c} active={c.id === currentId && view.kind === 'chat'} t={t}
      onOpen={() => openConv(c.id)} onMenu={(x, y) => setMenu({ id: c.id, x, y })} />
  )

  return (
    <main className="mc-page" dir={dir} lang={lang} data-theme={theme}>
      <header className="mc-top">
        <button type="button" className="mc-round" aria-label={t.menu} onClick={() => setDrawer(true)}><IconMenu /></button>
        <h1>{title}</h1>
        <button type="button" className="mc-round" aria-label={t.newChat} onClick={() => newChat()}><IconEdit /></button>
      </header>

      {drawer && <div className="mc-backdrop" onClick={() => setDrawer(false)} />}
      <aside className={`mc-drawer${drawer ? ' open' : ''}`} aria-label={t.chats} aria-hidden={!drawer}>
        <div className="mc-drawer-head">
          <span className="mc-brand"><img src={logo} alt="" /><span className="mc-wordmark">{APP_NAME}</span></span>
          <button type="button" className="mc-icon" aria-label={t.close} onClick={() => setDrawer(false)}><IconClose /></button>
        </div>
        <nav className="mc-nav">
          <button type="button" onClick={() => newChat()}><span className="ic chat"><IconChat /></span>{t.chats}</button>
          <button type="button" onClick={() => { setView({ kind: 'projects' }); setDrawer(false) }}><span className="ic folder"><IconFolder /></span>{t.projects}</button>
        </nav>
        <div className="mc-list">
          {groups.pinned.length > 0 && <><h3>{t.pinned}</h3><ul>{groups.pinned.map(row)}</ul></>}
          {groups.recent.length > 0 && <><h3>{t.recents}</h3><ul>{groups.recent.map(row)}</ul></>}
          {convs.length === 0 && <p className="mc-muted">{t.noChats}</p>}
        </div>
        <div className="mc-drawer-foot">
          <button type="button" className="mc-round" aria-label={t.settings} onClick={() => { setDrawer(false); setDialog({ t: 'settings' }) }}><IconGear /></button>
          <label className="mc-searchbox"><IconSearch /><input placeholder={t.search} value={search} onChange={e => setSearch(e.target.value)} /></label>
          <button type="button" className="mc-round solid" aria-label={t.newChat} onClick={() => newChat()}><IconEdit /></button>
        </div>
      </aside>

      {view.kind === 'chat' && (
        <section className="mc-thread" aria-live="polite">
          {turns.length === 0 && (
            <div className="mc-empty">
              <span className="mc-logo-glow"><img src={logo} alt="" className="mc-empty-logo" /></span>
              <h2>{t.appGreeting}</h2>
              <span className="mc-pill"><i />{unlimited ? t.unlimitedPill : t.dailyPill(dailyLimit)}</span>
              {pendingProject && <span className="mc-pill accent">{t.inProject(projectOf(pendingProject)?.name ?? '')}</span>}
              <p>{t.homeHint}</p>
              <div className="mc-suggest">
                {t.suggestions.map((x, i) => {
                  const Ic = SUGGEST_ICONS[i % SUGGEST_ICONS.length]
                  return <button key={x.title} type="button" disabled={busy || activeSelected.length === 0} onClick={() => send(undefined, x.prompt)}><Ic />{x.title}</button>
                })}
              </div>
              {modelsError && <div className="mc-notice">{t.modelsLoadFailed} <button type="button" className="mc-link" onClick={() => { setModelsError(false); void loadModels() }}>{t.retry}</button></div>}
            </div>
          )}
          {turns.map(turn => {
            const a = turn.answer
            const drafts = Object.entries(turn.drafts)
            return (
              <article key={turn.id} className="mc-turn">
                <div className="mc-user">
                  {turn.images?.length ? <div className="mc-user-imgs">{turn.images.map((u, i) => <img key={i} src={u} alt="" />)}</div> : null}
                  {turn.prompt}
                </div>
                <div className="mc-assistant">
                  <div className="mc-by">
                    <img src={logo} alt="" /><b>{APP_NAME}</b><span>·</span>
                    <em dir="ltr">{(turn.kind !== 'image' && a.status === 'done' && a.by?.length ? a.by : turn.models).map(labelOf).join(' + ')}</em>
                    {turn.gh && <span className="mc-ghrepo" dir="ltr">{turn.repo}</span>}
                  </div>
                  {a.status === 'loading' && (
                    <div className="mc-loading" role="status">
                      <i /><i /><i />
                      {turn.models.length > 1 && (
                        <span>{a.phase === 'merging'
                          ? t.merging
                          : t.thinkingTogether(drafts.filter(([, d]) => d.status !== 'loading').length, turn.models.length)}</span>
                      )}
                    </div>
                  )}
                  {a.status === 'error' && (
                    <div className="mc-error">
                      <p>{a.error}</p>
                      {a.retryAt != null && a.retryAt > now && <p className="mc-retry">{t.returnsIn(formatWait(a.retryAt - now, lang), clockTime(a.retryAt, lang))}</p>}
                      <button type="button" className="mc-link" onClick={() => retry(turn)}>{t.retry}</button>
                    </div>
                  )}
                  {a.status === 'done' && (
                    <>
                      {a.text
                        ? <div className="mc-md"><ReactMarkdown remarkPlugins={[remarkGfm]} components={mdComponents}>{a.text}</ReactMarkdown></div>
                        : null}
                      {a.images?.length
                        ? <div className="mc-genimgs">{a.images.map((im, i) => (
                            <figure key={`${im.id}-${i}`}>
                              <img className="mc-genimg" src={im.src} alt={im.prompt ?? turn.prompt} />
                              <figcaption dir="ltr">{labelOf(im.id)} · <a href={im.src} download={`${APP_NAME}-${im.id.split('/').pop()}.jpg`}>{t.download}</a></figcaption>
                            </figure>
                          ))}</div>
                        : null}
                      {a.pending && (
                        <div className="mc-ghconfirm">
                          <b>{t.ghConfirmTitle}</b>
                          <p className="mc-ghconfirm-what">{a.pending.title}</p>
                          {a.pending.detail ? <p className="mc-muted mc-small" dir="auto">{a.pending.detail}</p> : null}
                          <div className="mc-ghconfirm-actions">
                            <button type="button" className="mc-btn primary" onClick={() => { if (currentId) void resolvePending(currentId, turn, true) }}>{t.ghConfirmRun}</button>
                            <button type="button" className="mc-btn" onClick={() => { if (currentId) void resolvePending(currentId, turn, false) }}>{t.ghCancelAction}</button>
                          </div>
                        </div>
                      )}
                      {a.steps?.length
                        ? <ul className="mc-ghsteps">{a.steps.map((s, i) => {
                            const verb = !s.ok ? t.ghFailed
                              : s.tool === 'write' ? t.ghWrote
                                : s.tool === 'read' ? t.ghRead
                                  : s.tool === 'commit' ? t.ghCommitted
                                    : s.tool === 'pr' ? t.ghPr
                                      : s.tool === 'repo' ? t.ghRepoNew
                                        : s.tool === 'run' ? t.ghRan
                                          : s.tool === 'status' ? t.ghRunStatus
                                            : s.tool === 'releases' ? t.ghReleases
                                              : t.ghListed
                            return (
                              <li key={`${s.tool}-${s.path}-${i}`} className={s.ok ? '' : 'bad'}>
                                <span className="k">{verb}</span>
                                <code dir="ltr">{s.path}</code>
                                {s.note ? <span className="mc-ghnote">{s.note}</span> : null}
                                {s.url ? <a href={s.url} target="_blank" rel="noreferrer">{t.ghOpen} ↗</a> : null}
                              </li>
                            )
                          })}</ul>
                        : null}
                      <div className="mc-actions">
                        {a.text
                          ? <button type="button" onClick={() => void copyText(a.text ?? '')}><IconCopy />{t.copy}</button>
                          : null}
                        <button type="button" onClick={() => retry(turn)} disabled={busy}><IconRefresh />{t.regenerate}</button>
                        {a.text && <button type="button" onClick={() => void shareText(a.text ?? '')}><IconShare />{t.share}</button>}
                      </div>
                    </>
                  )}
                  {drafts.length > 1 && a.status !== 'loading' && (
                    <details className="mc-drafts">
                      <summary>{t.showDrafts}</summary>
                      {drafts.map(([id, d]) => (
                        <div key={id} className={`mc-draft ${d.status}`}>
                          <strong>{labelOf(id)}</strong>
                          {d.status === 'done'
                            ? <div className="mc-md"><ReactMarkdown remarkPlugins={[remarkGfm]} components={mdComponents}>{d.text ?? ''}</ReactMarkdown></div>
                            : <p className="mc-muted">{d.error}{d.retryAt != null && d.retryAt > now ? t.returnsAt(clockTime(d.retryAt, lang)) : ''}</p>}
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
      )}

      {view.kind === 'projects' && (
        <section className="mc-thread mc-page-body">
          <button type="button" className="mc-btn primary wide" onClick={() => setDialog({ t: 'newProject' })}><IconPlus />{t.newProject}</button>
          {projects.length === 0 && <div className="mc-empty-projects"><span><IconFolder /></span><p>{t.projectsEmpty}</p></div>}
          <ul className="mc-cards">
            {projects.map(p => (
              <li key={p.id}>
                <button type="button" className="mc-card" onClick={() => setView({ kind: 'project', id: p.id })}>
                  <span className="mc-card-ic"><IconFolder /></span>
                  <span className="mc-card-txt"><b>{p.name}</b><small>{t.chatCount(convs.filter(c => c.projectId === p.id).length)}</small></span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {view.kind === 'project' && projectView && (
        <section className="mc-thread mc-page-body">
          <div className="mc-toolbar">
            <button type="button" className="mc-btn" onClick={() => setView({ kind: 'projects' })}>← {t.back}</button>
            <button type="button" className="mc-btn" onClick={() => setDialog({ t: 'renameProject', id: projectView.id })}>{t.rename}</button>
            <button type="button" className="mc-btn danger-text" onClick={() => setDialog({ t: 'deleteProject', id: projectView.id })}>{t.delete}</button>
          </div>
          <button type="button" className="mc-btn primary wide" onClick={() => newChat(projectView.id)}><IconPlus />{t.newChatInProject}</button>
          {convs.filter(c => c.projectId === projectView.id).length === 0
            ? <p className="mc-muted center">{t.noChatsInProject}</p>
            : <ul className="mc-list-plain">{sortConversations(convs.filter(c => c.projectId === projectView.id)).pinned.concat(sortConversations(convs.filter(c => c.projectId === projectView.id)).recent).map(row)}</ul>}
        </section>
      )}

      {notice && <div className="mc-toast" role="status">{notice}</div>}

      {view.kind === 'chat' && (
        <form className="mc-composer" onSubmit={send}>
          {attachments.length > 0 && (
            <div className="mc-thumbs">
              {attachments.map((u, i) => (
                <span key={u.slice(-40) + i} className="mc-thumb">
                  <img src={u} alt="" />
                  <button type="button" aria-label={t.removeImage} onClick={() => setAttachments(prev => prev.filter((_, j) => j !== i))}><IconClose /></button>
                </span>
              ))}
            </div>
          )}
          {ghOn && (
            <div className="mc-ghbar">
              <IconCode />
              <span dir="ltr">{gh.repo || GITHUB_REPO}</span>
              <button type="button" onClick={() => setDialog({ t: 'settings' })}>{t.ghChange}</button>
            </div>
          )}
          {rec === 'idle' ? (
            <textarea
              ref={taRef}
              value={prompt}
              onChange={e => setPrompt(clampWords(e.target.value, MAX_MESSAGE_WORDS))}
              placeholder={imageMode ? t.imagePlaceholder : ghOn ? t.ghPlaceholder : activeSelected.length ? t.placeholder : t.pickModelFirst}
              rows={1}
              onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send() } }}
            />
          ) : (
            <div className="mc-recbar" role="status">
              <i className="mc-recdot" />
              <span>{rec === 'recording' ? t.recording : t.transcribing}</span>
              {rec === 'recording' && <b dir="ltr">{String(Math.floor(recSecs / 60)).padStart(2, '0')}:{String(recSecs % 60).padStart(2, '0')}</b>}
              {rec === 'recording' && <span className="mc-wave"><i /><i /><i /><i /></span>}
              {rec === 'recording' && <button type="button" className="mc-link" onClick={() => stopRecording(true)}>{t.micCancel}</button>}
              {rec === 'recording' && <button type="button" className="mc-btn primary" onClick={() => stopRecording(false)}>{t.micDone}</button>}
            </div>
          )}
          <div className="mc-composer-row">
            <input ref={fileRef} type="file" accept="image/*" multiple hidden onChange={e => void addFiles(e.target.files)} />
            <button type="button" className="mc-tool" aria-label={t.attach} disabled={attachments.length >= MAX_ATTACH || imageMode} onClick={() => fileRef.current?.click()}><IconImage /></button>
            <button type="button" className={`mc-tool${imageMode ? ' on' : ''}`} aria-label={t.imageMode} aria-pressed={imageMode}
              onClick={() => { setImageMode(v => !v); if (!imageMode) { setAttachments([]); flash(imageSelected.length ? t.imageWillUse(imageSelected.map(labelOf).join(', ')) : t.imageModeOn) } }}><IconSparkle /></button>
            {ghStatus?.connected && (
              <button type="button" className={`mc-tool${ghOn ? ' on' : ''}`} aria-label={t.ghMode} aria-pressed={ghOn}
                onClick={() => { setGh(g => ({ ...g, on: !ghOn })); flash(!ghOn ? t.ghOn(gh.repo || GITHUB_REPO) : t.ghOff) }}><IconCode /></button>
            )}
            <button type="button" className="mc-model-chip" onClick={() => setSheet(true)} aria-haspopup="dialog"><span dir="auto">{chipLabel}</span> <i>▾</i></button>
            {wordCount > MAX_MESSAGE_WORDS - 1000 && <span className="mc-count">{t.charCount(wordCount, MAX_MESSAGE_WORDS)}</span>}
            <button type="button" className={`mc-tool${rec !== 'idle' ? ' rec' : ''}`} aria-label={t.mic} disabled={rec === 'transcribing' || busy} onClick={() => (rec === 'recording' ? stopRecording(false) : void startRecording())}><IconMic /></button>
            {busy
              ? <button type="button" className="mc-send stop" aria-label={t.stop} onClick={stopAll}><IconStop /></button>
              : <button type="submit" className="mc-send" disabled={!prompt.trim() || (imageMode ? imageSelected.length === 0 : activeSelected.length === 0) || rec !== 'idle'} aria-label={t.send}><IconArrowUp /></button>}
          </div>
        </form>
      )}

      <nav className="mc-tabs">
        <button type="button" className={view.kind === 'chat' ? 'on' : ''} onClick={() => { if (view.kind !== 'chat') setView({ kind: 'chat' }) }}><span className="ic chat"><IconChat /></span>{t.chats}</button>
        <button type="button" className={view.kind !== 'chat' ? 'on' : ''} onClick={() => setView({ kind: 'projects' })}><span className="ic folder"><IconFolder /></span>{t.projects}</button>
      </nav>

      {menu && menuConv && (
        <>
          <div className="mc-backdrop clear" onClick={() => setMenu(null)} onContextMenu={e => { e.preventDefault(); setMenu(null) }} />
          <ul className="mc-menu" role="menu" style={{
            top: Math.min(menu.y, window.innerHeight - 230),
            left: Math.min(Math.max(8, menu.x - 100), window.innerWidth - 228),
          }}>
            <li><button type="button" role="menuitem" onClick={() => { patchConv(menuConv.id, c => ({ ...c, pinned: !c.pinned })); setMenu(null) }}><span className="ic pin"><IconPin /></span>{menuConv.pinned ? t.unpin : t.pin}</button></li>
            <li><button type="button" role="menuitem" onClick={() => { setDialog({ t: 'rename', id: menuConv.id }); setMenu(null) }}><span className="ic"><IconEdit /></span>{t.rename}</button></li>
            <li><button type="button" role="menuitem" onClick={() => { setDialog({ t: 'pick', id: menuConv.id }); setMenu(null) }}><span className="ic folder"><IconFolder /></span>{t.addToProject}</button></li>
            <li className="sep"><button type="button" role="menuitem" className="danger-text" onClick={() => { setDialog({ t: 'delete', id: menuConv.id }); setMenu(null) }}><span className="ic"><IconTrash /></span>{t.delete}</button></li>
          </ul>
        </>
      )}

      {dialog?.t === 'rename' && (
        <TextDialog title={t.renameChat} placeholder={t.chatName} initial={convs.find(c => c.id === dialog.id)?.title ?? ''} action={t.save} t={t}
          onSubmit={v => { patchConv(dialog.id, c => ({ ...c, title: v })); setDialog(null) }} onClose={() => setDialog(null)} />
      )}
      {dialog?.t === 'delete' && (
        <ConfirmDialog title={t.deleteChatTitle} body={t.deleteChatBody} action={t.delete} t={t} onConfirm={() => removeConv(dialog.id)} onClose={() => setDialog(null)} />
      )}
      {dialog?.t === 'newProject' && (
        <TextDialog title={t.newProject} placeholder={t.projectName} initial="" action={t.create} t={t}
          onSubmit={v => createProject(v, dialog.assign)} onClose={() => setDialog(null)} />
      )}
      {dialog?.t === 'renameProject' && (
        <TextDialog title={t.renameProject} placeholder={t.projectName} initial={projectOf(dialog.id)?.name ?? ''} action={t.save} t={t}
          onSubmit={v => { setProjects(prev => prev.map(p => p.id === dialog.id ? { ...p, name: v } : p)); setDialog(null) }} onClose={() => setDialog(null)} />
      )}
      {dialog?.t === 'deleteProject' && (
        <ConfirmDialog title={t.deleteProject} body={t.deleteProjectBody} action={t.delete} t={t} onConfirm={() => removeProject(dialog.id)} onClose={() => setDialog(null)} />
      )}
      {dialog?.t === 'pick' && (
        <Modal title={t.chooseProject} onClose={() => setDialog(null)} label={t.close}>
          <ul className="mc-pick">
            <li><button type="button" className={!convs.find(c => c.id === dialog.id)?.projectId ? 'on' : ''}
              onClick={() => { patchConv(dialog.id, c => ({ ...c, projectId: undefined })); setDialog(null) }}>{t.noProject}</button></li>
            {projects.map(p => (
              <li key={p.id}><button type="button" className={convs.find(c => c.id === dialog.id)?.projectId === p.id ? 'on' : ''}
                onClick={() => { patchConv(dialog.id, c => ({ ...c, projectId: p.id })); setDialog(null) }}><IconFolder /> {p.name}</button></li>
            ))}
            <li><button type="button" onClick={() => setDialog({ t: 'newProject', assign: dialog.id })}><IconPlus /> {t.newProject}</button></li>
          </ul>
        </Modal>
      )}
      {dialog?.t === 'settings' && (
        <Modal title={t.settings} onClose={() => setDialog(null)} label={t.close}>
          <h3 className="mc-set-title">{t.theme}</h3>
          <div className="mc-seg" role="group" aria-label={t.theme}>
            {(['dark', 'light', 'system'] as const).map(p => (
              <button key={p} type="button" className={themePref === p ? 'on' : ''} aria-pressed={themePref === p} onClick={() => setThemePref(p)}>
                {p === 'dark' ? t.themeDark : p === 'light' ? t.themeLight : t.themeSystem}
              </button>
            ))}
          </div>
          <h3 className="mc-set-title">{t.language}</h3>
          <div className="mc-seg" role="group" aria-label={t.language}>
            <button type="button" className={lang === 'ar' ? 'on' : ''} aria-pressed={lang === 'ar'} onClick={() => setLang('ar')}>العربية</button>
            <button type="button" className={lang === 'en' ? 'on' : ''} aria-pressed={lang === 'en'} onClick={() => setLang('en')}>English</button>
          </div>
          <h3 className="mc-set-title">{t.account}</h3>
          <div className="mc-about-row"><div>
            <b dir="ltr">{account?.username ?? '—'}</b>
            <div className="mc-muted">{unlimited ? t.unlimitedAccount : t.limitAccount(dailyLimit)}</div>
          </div></div>
          <button type="button" className="mc-btn danger-text wide" onClick={() => void signOut()}>{t.logout}</button>
          <>
            <h3 className="mc-set-title">{t.ghTitle}</h3>
            <ul className="mc-conns">
              <li className={ghStatus?.connected ? 'on' : ''}>
                <span className="mc-conn-ic"><IconCode /></span>
                <span>
                  <b>{t.connGithub}</b>
                  <small dir="auto">{ghRowLine}</small>
                </span>
                {ghStatus?.connected && !ghStatus.needsReconnect ? (
                  <em className="mc-conn-on">{t.connReady}</em>
                ) : (
                  <button type="button" className="mc-btn primary mc-conn-btn" disabled={ghBusy || !ghStatus} onClick={() => void connectOauth()}>
                    {ghStatus?.needsReconnect ? t.ghReconnectShort : t.connLink}
                  </button>
                )}
              </li>
              <li className={cfStatus?.connected ? 'on' : ''}>
                <span className="mc-conn-ic"><IconSparkle /></span>
                <span>
                  <b>{t.connCloudflare}</b>
                  <small dir="auto">{cfStatus?.connected ? (cfStatus.account || t.connReady) : t.cfNotConnected}</small>
                </span>
                {cfStatus?.connected && !cfStatus.needsReconnect ? (
                  <em className="mc-conn-on">{t.connReady}</em>
                ) : (
                  <button type="button" className="mc-btn primary mc-conn-btn" disabled={cfBusy || !cfStatus} onClick={() => void connectCf()}>
                    {cfStatus?.needsReconnect ? t.ghReconnectShort : t.connLink}
                  </button>
                )}
              </li>
              {[t.connWeb, t.connDrive, t.connGmail, t.connCalendar].map(name => (
                <li key={name}><span className="mc-conn-ic"><IconPlus /></span><span><b>{name}</b></span><em>{t.connSoon}</em></li>
              ))}
            </ul>
            <p className="mc-muted">{t.ghSoonHint}</p>
            {ghStatus && !ghStatus.oauth && <p className="mc-muted mc-small">{t.ghServerNoOauth}</p>}
            {ghStatus?.connected && (
              <>
                <label className="mc-field-label" htmlFor="gh-repo">{t.ghRepo}</label>
                <input id="gh-repo" className="mc-field" dir="ltr" value={gh.repo} placeholder={GITHUB_REPO}
                  onChange={e => setGh(g => ({ ...g, repo: e.target.value.trim() }))}
                  onBlur={() => void saveGhRepo(gh.repo, gh.branch)} />
                <label className="mc-field-label" htmlFor="gh-branch">{t.ghBranch}</label>
                <input id="gh-branch" className="mc-field" dir="ltr" value={gh.branch}
                  onChange={e => setGh(g => ({ ...g, branch: e.target.value.trim() || 'main' }))}
                  onBlur={() => void saveGhRepo(gh.repo, gh.branch)} />
                <button type="button" className="mc-btn wide" disabled={ghBusy} onClick={() => void loadRepos()}>
                  {ghBusy ? t.ghLoadingRepos : t.ghLoadRepos}
                </button>
                {ghRepos.length > 0 && (
                  <ul className="mc-ghrepos">
                    {ghRepos.map(r => (
                      <li key={r.full_name}>
                        <button type="button" className={r.full_name === gh.repo ? 'on' : ''}
                          onClick={() => { const br = r.branch || 'main'; setGh(g => ({ ...g, repo: r.full_name, branch: br })); void saveGhRepo(r.full_name, br) }}>
                          <span dir="ltr">{r.full_name}</span>{r.private ? <small> · private</small> : null}
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
                <button type="button" className="mc-btn wide danger-text mc-disconnect" disabled={ghBusy} onClick={() => void disconnectGh()}>{t.ghDisconnect}</button>
              </>
            )}
          </>
          <>
            {cfStatus?.connected && <h3 className="mc-set-title">{t.connCloudflare}</h3>}
            <CloudflareCard key={cfStatus?.accountId || cfStatus?.account || 'cf'} t={t} flash={flash} status={cfStatus} onRefresh={refreshCfStatus}
              onScopeNeeded={(label: string) => setScopeNeed({ provider: 'cloudflare', label })} />
          </>
          <h3 className="mc-set-title">{t.about}</h3>
          <div className="mc-about-row"><img src={logo} alt="" /><div><b>{APP_NAME}</b><div className="mc-muted">{t.version(CURRENT_BUILD)}</div></div></div>
          <p className="mc-muted">{unlimited ? t.aboutTextUnlimited(models.length) : t.aboutText(models.length, dailyLimit)}</p>
        </Modal>
      )}

      {scopeNeed && (
        <Modal title={t.scopeTitle} onClose={() => setScopeNeed(null)} label={t.close}>
          <p className="mc-muted">{t.scopeBody(scopeNeed.label)}</p>
          <div className="mc-modal-actions">
            <button type="button" className="mc-btn" onClick={() => setScopeNeed(null)}>{t.scopeLater}</button>
            <button type="button" className="mc-btn primary" onClick={() => {
              const provider = scopeNeed.provider
              setScopeNeed(null)
              if (provider === 'github') void connectOauth()
              else void connectCf()
            }}>{t.scopeApprove}</button>
          </div>
        </Modal>
      )}

      {sheet && (
        <>
          <div className="mc-backdrop" onClick={() => setSheet(false)} />
          <div className="mc-sheet" role="dialog" aria-label={t.models}>
            <div className="mc-grab" />
            {imageMode ? (
              <>
                <h2>{t.imageModels}</h2>
                <p className="mc-muted">{t.imageModelsHint} {t.imagesLeft(Math.max(0, imageLimit - (used['@image'] ?? 0)), imageLimit)}</p>
                {imageModels.length === 0 && <p className="mc-muted">{t.noImageModels}</p>}
                <ul>
                  <li>
                    <button type="button" className="mc-row" disabled={imageModels.length === 0}
                      onClick={() => setImageSelected(imageSelected.length === imageModels.length ? imageModels.slice(0, 1).map(m => m.id) : imageModels.map(m => m.id))}>
                      <span><b>{t.allImageModels}</b><small>{imageModels.length}</small></span>
                      <span className={`mc-box${imageModels.length > 0 && imageSelected.length === imageModels.length ? ' on' : ''}`}>{imageModels.length > 0 && imageSelected.length === imageModels.length ? <IconCheck /> : null}</span>
                    </button>
                  </li>
                  {imageModels.map(m => {
                    const on = imageSelected.includes(m.id)
                    return (
                      <li key={m.id}>
                        <button type="button" className="mc-row" aria-pressed={on}
                          onClick={() => setImageSelected(prev => prev.includes(m.id) ? (prev.length > 1 ? prev.filter(x => x !== m.id) : prev) : [...prev, m.id])}>
                          <span><b dir="ltr">{m.label}</b><small>{lang === 'ar' ? (m.desc ?? m.maker) : m.maker}</small></span>
                          <span className={`mc-box${on ? ' on' : ''}`}>{on ? <IconCheck /> : null}</span>
                        </button>
                      </li>
                    )
                  })}
                </ul>
              </>
            ) : (
              <>
              <h2>{t.models}</h2>
              <p className="mc-muted">{activeSelected.length > 1 ? t.modelsTogether : t.modelsPickSome}</p>
              <ul>
                <li>
                  <button type="button" className="mc-row" disabled={selectableIds.length === 0}
                    onClick={() => setSelected(allSelected ? selectableIds.slice(0, 1) : selectableIds)}>
                    <span><b>{t.allModels}</b><small>{t.thinkTogether}</small></span>
                    <span className={`mc-box${allSelected ? ' on' : ''}`}>{allSelected ? <IconCheck /> : null}</span>
                  </button>
                </li>
                {models.map(m => {
                  const until = blockedUntil(m.id)
                  const left = Math.max(0, dailyLimit - (used['*'] ?? 0))
                  const out = until > now || (!unlimited && left === 0)
                  const returnAt = until > now ? until : nextUtcMidnight(now)
                  const on = selected.includes(m.id) && !out
                  return (
                    <li key={m.id}>
                      <button type="button" className={`mc-row${out ? ' paused' : ''}`} disabled={out} aria-pressed={selected.includes(m.id)} onClick={() => toggleModel(m.id)}>
                        <span>
                          <b>{m.label}</b>
                          <small>{out ? t.pausedUntil(formatWait(returnAt - now, lang), clockTime(returnAt, lang)) : `${lang === 'ar' ? (m.desc ?? m.maker) : m.maker} · ${unlimited ? t.unlimitedShort : t.left(left, dailyLimit)}`}</small>
                        </span>
                        <span className={`mc-box${on ? ' on' : ''}`}>{on ? <IconCheck /> : null}</span>
                      </button>
                    </li>
                  )
                })}
              </ul>
              </>
            )}
            <button type="button" className="mc-done" onClick={() => setSheet(false)}>{t.confirmSelection}</button>
          </div>
        </>
      )}
    </main>
  )
}
