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
  await click(button('تم'))
}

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
    const merge = calls[3]
    expect(merge.model).toBe('@cf/openai/gpt-oss-120b')
    expect(merge.messages).toHaveLength(1)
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

  it('keeps conversations in the drawer, pins and deletes them', async () => {
    mockApi(c => ok(`رد ${c.model}`))
    await mount()
    await send('أول دردشة')
    await click(button('دردشة جديدة'))
    await send('تاني دردشة')
    await click(container.querySelector('button[aria-label="القائمة"]')!)
    expect(text()).toContain('أول دردشة')
    expect(text()).toContain('تاني دردشة')
    await click(container.querySelectorAll('button[aria-label="تثبيت"]')[0])
    expect(text()).toContain('المثبّتة')
    await click(container.querySelector('button[aria-label="حذف"]')!)
    expect(text()).toContain('حذف هذه الدردشة؟')
    await click(button('حذف'))
    expect(JSON.parse(localStorage.getItem('mc_convs_v2')!)).toHaveLength(1)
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
})
