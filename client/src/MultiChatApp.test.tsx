// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'

const MODELS = [
  { id: '@cf/openai/gpt-oss-120b', label: 'Alpha', maker: 'X' },
  { id: '@cf/meta/llama-3.3-70b-instruct-fp8-fast', label: 'Beta', maker: 'Y' },
  { id: 'm/c', label: 'Gamma', maker: 'Z' },
]
type Msg = { role: string; content: string }
type Call = { uid: string; model: string; messages: Msg[] }

let root: Root
let container: HTMLDivElement

beforeAll(() => { Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true }) })
beforeEach(() => {
  localStorage.clear()
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})
afterEach(() => {
  act(() => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

function mockApi(handler: (call: Call) => Response) {
  const calls: Call[] = []
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const u = String(url)
    if (u.endsWith('/api/models')) return new Response(JSON.stringify({ models: MODELS, dailyLimit: 100 }), { status: 200 })
    if (u.includes('/api/usage')) return new Response(JSON.stringify({ limit: 100, used: {} }), { status: 200 })
    const body = JSON.parse(String(init?.body)) as Call
    calls.push(body)
    return handler(body)
  }))
  return calls
}
const ok = (answer: string) => new Response(JSON.stringify({ answer, ms: 10, remaining: 99, limit: 100 }), { status: 200 })

async function flush() { await act(async () => { await new Promise(r => setTimeout(r, 0)) }) }

async function mount() {
  vi.stubEnv('VITE_CHAT_API_URL', 'https://chat.example.test')
  vi.resetModules()
  const { default: MultiChatApp } = await import('./MultiChatApp')
  await act(async () => { root.render(<MultiChatApp />) })
  await flush()
}

const text = () => container.textContent ?? ''
const button = (label: string) =>
  [...container.querySelectorAll('button')].find(b => b.textContent?.includes(label)) as HTMLButtonElement
const box = () => container.querySelector('textarea') as HTMLTextAreaElement
const sendBtn = () => container.querySelector('button[aria-label="إرسال"]') as HTMLButtonElement

async function click(el: Element) { await act(async () => { (el as HTMLElement).click() }); await flush() }
async function type(value: string) {
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!
    setter.call(box(), value)
    box().dispatchEvent(new Event('input', { bubbles: true }))
  })
}
async function send(value: string) {
  await type(value)
  await click(sendBtn())
  await flush(); await flush(); await flush()
}
async function selectAll() {
  await click(button('▾'))
  await click(button('كل النماذج'))
  await click(button('تأكيد الاختيار'))
}
const labelBtn = (label: string) => container.querySelector(`button[aria-label="${label}"]`) as HTMLButtonElement
async function setInput(el: HTMLInputElement, value: string) {
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
    setter.call(el, value)
    el.dispatchEvent(new Event('input', { bubbles: true }))
  })
}
async function longPress(row: Element) {
  await act(async () => { row.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 50, clientY: 100 })) })
  await flush()
}
const menuItem = (label: string) =>
  [...container.querySelectorAll('[role="menuitem"]')].find(b => b.textContent?.includes(label)) as HTMLButtonElement

describe('MultiChatApp', () => {
  it('sends a stable anonymous uid and answers directly with one model', async () => {
    const calls = mockApi(c => ok(`رد ${c.model}`))
    await mount()
    await send('مرحبا')
    expect(calls).toHaveLength(1)
    expect(calls[0].uid).toMatch(/^[A-Za-z0-9_-]{16,64}$/)
    expect(text()).toContain('مرحبا')
    expect(text()).toContain('رد @cf/openai/gpt-oss-120b')
    await send('تاني')
    expect(calls[1].uid).toBe(calls[0].uid)
  })

  it('with several models drafts in parallel then merges into one answer', async () => {
    const calls = mockApi(c => c.messages[0].content.includes('المسودة 1') ? ok('الرد النهائي') : ok(`مسودة ${c.model}`))
    await mount()
    await selectAll()
    await send('سؤال')
    expect(calls).toHaveLength(4) // 3 drafts + 1 merge
    expect(calls[3].model).toBe('@cf/openai/gpt-oss-120b')
    expect(calls[3].messages).toHaveLength(1)
    expect(text()).toContain('الرد النهائي')
    expect(text()).toContain('عرض ردود النماذج')
  })

  it('falls back to the next model when the merge model fails', async () => {
    const calls = mockApi(c => {
      const isMerge = c.messages[0].content.includes('المسودة 1')
      if (isMerge && c.model === '@cf/openai/gpt-oss-120b') return new Response(JSON.stringify({ error: 'x', code: 'error' }), { status: 502 })
      return isMerge ? ok('دمج بديل') : ok(`مسودة ${c.model}`)
    })
    await mount()
    await selectAll()
    await send('سؤال')
    expect(text()).toContain('دمج بديل')
    expect(calls.filter(c => c.messages[0].content.includes('المسودة 1')).map(c => c.model)[1]).toBe('@cf/meta/llama-3.3-70b-instruct-fp8-fast')
  })

  it('pauses a model that hit the daily limit and shows when it returns', async () => {
    mockApi(() => new Response(JSON.stringify({ error: 'خلص الحد اليومي', code: 'limit', retryAfter: 3600 }), { status: 429 }))
    await mount()
    await send('سؤال')
    expect(text()).toContain('خلص الحد اليومي')
    expect(text()).toContain('سيعمل مجددًا بعد')
    expect(sendBtn().disabled).toBe(true)
    await click(button('▾'))
    expect(text()).toContain('متوقف')
  })

  it('long-press menu pins, renames and deletes a chat', async () => {
    mockApi(c => ok(`رد ${c.model}`))
    await mount()
    await send('أول دردشة')
    await click(labelBtn('دردشة جديدة'))
    await send('تاني دردشة')
    const titles = () => [...container.querySelectorAll('.mc-conv-title')]
    expect(titles()).toHaveLength(2)

    await longPress(titles().find(r => r.textContent?.includes('أول'))!)
    await click(menuItem('تثبيت'))
    expect(text()).toContain('المثبّتة')

    await longPress(titles().find(r => r.textContent?.includes('أول'))!)
    await click(menuItem('إعادة تسمية'))
    await setInput(container.querySelector('.mc-modal input') as HTMLInputElement, 'اسم جديد')
    await click(container.querySelector('.mc-modal button[type="submit"]')!)
    expect(text()).toContain('اسم جديد')

    await longPress(titles().find(r => r.textContent?.includes('تاني'))!)
    await click(menuItem('حذف'))
    expect(text()).toContain('حذف الدردشة؟')
    await click(container.querySelector('.mc-modal .mc-btn.danger')!)
    expect(JSON.parse(localStorage.getItem('mc_convs_v2')!)).toHaveLength(1)
  })

  it('creates a project from the "add to project" menu and lists the chat inside it', async () => {
    mockApi(c => ok(`رد ${c.model}`))
    await mount()
    await send('دردشة المشروع')
    await longPress(container.querySelector('.mc-conv-title')!)
    await click(menuItem('إضافة إلى مشروع'))
    await click(button('مشروع جديد'))
    await setInput(container.querySelector('.mc-modal input') as HTMLInputElement, 'عملي')
    await click(container.querySelector('.mc-modal button[type="submit"]')!)
    expect(JSON.parse(localStorage.getItem('mc_projects_v1')!)).toHaveLength(1)
    expect(JSON.parse(localStorage.getItem('mc_convs_v2')!)[0].projectId).toBeTruthy()

    await click(container.querySelector('nav.mc-nav button:nth-child(2)')!)
    expect(text()).toContain('عملي')
    await click(container.querySelector('.mc-card')!)
    expect(container.querySelector('.mc-page-body .mc-conv-title')?.textContent).toContain('دردشة المشروع')
  })

  it('settings switch the language and theme', async () => {
    mockApi(c => ok(`رد ${c.model}`))
    await mount()
    expect(text()).toContain('كيف أساعدك اليوم؟')
    await click(labelBtn('الإعدادات'))
    await click(button('English'))
    expect(text()).toContain('How can I help you today?')
    expect(JSON.parse(localStorage.getItem('mc_lang_v1')!)).toBe('en')
    await click(button('Light'))
    expect(container.querySelector('.mc-page')?.getAttribute('data-theme')).toBe('light')
  })

  it('limits a message to 5000 words', async () => {
    mockApi(c => ok(`رد ${c.model}`))
    await mount()
    await type(Array.from({ length: 6000 }, (_, i) => `كلمة${i}`).join(' '))
    expect(box().value.trim().split(/\s+/).length).toBe(5000)
    expect(text()).toContain('5000/5000')
  })

  it('restores the last conversation after a reload', async () => {
    mockApi(c => ok(`رد ${c.model}`))
    await mount()
    await send('رسالة محفوظة')
    act(() => root.unmount())
    root = createRoot(container)
    await mount()
    expect(text()).toContain('رسالة محفوظة')
  })

  it('creates a picture in image mode through /api/image', async () => {
    const urls: string[] = []
    const models: string[] = []
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      const u = String(url)
      urls.push(u)
      if (u.endsWith('/api/models')) return new Response(JSON.stringify({ models: MODELS, imageModels: [{ id: 'img/a', label: 'Pic A', maker: 'X' }, { id: 'img/b', label: 'Pic B', maker: 'Y' }], dailyLimit: 100 }), { status: 200 })
      if (u.includes('/api/usage')) return new Response(JSON.stringify({ limit: 100, used: {} }), { status: 200 })
      if (u.endsWith('/api/image')) {
        expect(JSON.parse(String(init?.body)).prompt).toBe('تفاحة وحمامة')
        models.push(JSON.parse(String(init?.body)).model)
        return new Response(JSON.stringify({ image: 'data:image/jpeg;base64,AAAA' }), { status: 200 })
      }
      return new Response('{}', { status: 500 })
    }))
    await mount()
    await click(labelBtn('إنشاء صورة'))
    expect(text()).toContain('Pic A')
    await click(button('▾'))
    expect(text()).toContain('نماذج الصور')
    await click(button('كل نماذج الصور'))
    await click(button('تأكيد الاختيار'))
    await type('تفاحة وحمامة')
    await click(sendBtn())
    await flush(); await flush()
    expect(models.sort()).toEqual(['img/a', 'img/b'])
    expect(urls.some(u => u.endsWith('/api/image'))).toBe(true)
    expect(urls.some(u => u.endsWith('/api/chat'))).toBe(false)
    expect(container.querySelectorAll('img.mc-genimg')).toHaveLength(2)
    expect(container.querySelector('img.mc-genimg')?.getAttribute('src')).toBe('data:image/jpeg;base64,AAAA')
  })

  it('shows a stop button while generating and stops cleanly', async () => {
    vi.stubGlobal('fetch', vi.fn((url: string, init?: RequestInit) => {
      const u = String(url)
      if (u.endsWith('/api/models')) return Promise.resolve(new Response(JSON.stringify({ models: MODELS, dailyLimit: 100 }), { status: 200 }))
      if (u.includes('/api/usage')) return Promise.resolve(new Response(JSON.stringify({ limit: 100, used: {} }), { status: 200 }))
      return new Promise((_, reject) => { init?.signal?.addEventListener('abort', () => reject(new DOMException('x', 'AbortError'))) })
    }))
    await mount()
    await type('سؤال طويل')
    await click(sendBtn())
    const stop = labelBtn('إيقاف')
    expect(stop).toBeTruthy()
    await click(stop)
    expect(text()).toContain('تم إيقاف التوليد')
    expect(labelBtn('إيقاف')).toBeFalsy()
  })
})
