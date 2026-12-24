import type { Conversation, Project, ThemePref } from './types'
import type { Lang } from './i18n'

const K_CONVS = 'mc_convs_v2'
const K_CURRENT = 'mc_current_v2'
const K_SELECTED = 'mc_selected_v1'
const K_IMG_SELECTED = 'mc_imgmodels_v1'
const K_BLOCKED = 'mc_blocked_v1'   // model id -> epoch ms when it should work again ('*' = every model)
const K_UID = 'mc_uid_v1'
const K_TOKEN = 'mc_token_v1'
const K_USER = 'mc_user_v1'
const MAX_CONVS = 60
const MAX_TURNS = 40

function read<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key)
    return raw ? (JSON.parse(raw) as T) : fallback
  } catch { return fallback }
}
function write(key: string, value: unknown): boolean {
  try { localStorage.setItem(key, JSON.stringify(value)); return true } catch { return false }
}

export function randomId(): string {
  try { return crypto.randomUUID() } catch { /* older WebViews */ }
  return Math.random().toString(36).slice(2) + Date.now().toString(36) + Math.random().toString(36).slice(2)
}

/** Anonymous per-install id, used only to count the daily limit. */
export function getUid(): string {
  const existing = read<string>(K_UID, '')
  if (/^[A-Za-z0-9_-]{16,64}$/.test(existing)) return existing
  const fresh = randomId()
  write(K_UID, fresh)
  return fresh
}

export function loadConversations(): Conversation[] {
  const list = read<Conversation[]>(K_CONVS, [])
  // A reload cannot resume in-flight requests: show them as failed so they can be retried.
  return list.map(c => ({
    ...c,
    turns: c.turns.map(t => ({
      ...t,
      drafts: Object.fromEntries(Object.entries(t.drafts).map(([id, d]) => [
        id, d.status === 'loading' ? { status: 'error' as const, error: 'انقطع الطلب.' } : d,
      ])),
      answer: t.answer.status === 'loading'
        ? { status: 'error' as const, error: 'انقطع الطلب. اضغط إعادة المحاولة.' }
        : t.answer,
    })),
  }))
}

export function saveConversations(list: Conversation[]): void {
  const pinned = list.filter(c => c.pinned)
  const rest = list.filter(c => !c.pinned).sort((a, b) => b.updatedAt - a.updatedAt).slice(0, Math.max(0, MAX_CONVS - pinned.length))
  // Pictures are kept in memory only: data URLs would fill the browser storage quickly.
  const lean = (t: Conversation['turns'][number]) => ({ ...t, images: undefined, answer: { ...t.answer, images: undefined } })
  const kept = [...pinned, ...rest].map(c => ({ ...c, turns: c.turns.slice(-MAX_TURNS).map(lean) }))
  if (write(K_CONVS, kept)) return
  // Storage full: keep the conversations but drop the per-model drafts.
  write(K_CONVS, kept.map(c => ({ ...c, turns: c.turns.map(t => ({ ...t, drafts: {} })) })))
}

export const loadCurrent = () => read<string | null>(K_CURRENT, null)
export const saveCurrent = (id: string | null) => { write(K_CURRENT, id) }
export const loadSelected = () => read<string[]>(K_SELECTED, [])
export const saveSelected = (ids: string[]) => { write(K_SELECTED, ids) }
export const loadImageSelected = () => read<string[]>(K_IMG_SELECTED, [])
export const saveImageSelected = (ids: string[]) => { write(K_IMG_SELECTED, ids) }
export const loadBlocked = () => read<Record<string, number>>(K_BLOCKED, {})
export const saveBlocked = (b: Record<string, number>) => { write(K_BLOCKED, b) }

const K_PROJECTS = 'mc_projects_v1'
const K_THEME = 'mc_theme_v2'
const K_LANG = 'mc_lang_v1'
export const loadProjects = () => read<Project[]>(K_PROJECTS, [])
export const saveProjects = (p: Project[]) => { write(K_PROJECTS, p) }
export function loadTheme(): ThemePref {
  const v = read<string>(K_THEME, 'dark')
  return v === 'light' || v === 'system' ? v : 'dark'
}
export const saveTheme = (t: ThemePref) => { write(K_THEME, t) }
export const loadLang = (): Lang => (read<string>(K_LANG, 'ar') === 'en' ? 'en' : 'ar')
export const saveLang = (l: Lang) => { write(K_LANG, l) }

// --- account session ---------------------------------------------------------
export interface Account { username: string; admin: boolean }

export const loadToken = (): string => {
  const v = read<string>(K_TOKEN, '')
  return typeof v === 'string' ? v : ''
}
export function saveToken(token: string): void {
  try {
    if (token) localStorage.setItem(K_TOKEN, JSON.stringify(token))
    else localStorage.removeItem(K_TOKEN)
  } catch { /* storage full or blocked */ }
}

export function loadUser(): Account | null {
  const v = read<Account | null>(K_USER, null)
  return v && typeof v.username === 'string' ? { username: v.username, admin: !!v.admin } : null
}
export function saveUser(user: Account | null): void {
  try {
    if (user) localStorage.setItem(K_USER, JSON.stringify(user))
    else localStorage.removeItem(K_USER)
  } catch { /* storage full or blocked */ }
}

// --- GitHub connector settings -----------------------------------------------
const K_GH = 'mc_gh_v1'
export interface GhPref { on: boolean; repo: string; branch: string }
export function loadGh(): GhPref {
  const v = read<Partial<GhPref>>(K_GH, {})
  return {
    on: !!v.on,
    repo: typeof v.repo === 'string' ? v.repo : '',
    branch: typeof v.branch === 'string' && v.branch ? v.branch : 'main',
  }
}
export const saveGh = (g: GhPref) => { write(K_GH, g) }
