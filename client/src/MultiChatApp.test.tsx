// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'

const MODELS = [
  { id: 'm/a', label: 'Alpha', maker: 'X' },
  { id: 'm/b', label: 'Beta', maker: 'Y' },
  { id: 'm/c', label: 'Gamma', maker: 'Z' },
]
type Msg = { role: string; content: string }
type Call = { model: string; messages: Msg[] }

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

function mockApi(handler: (model: string) => Response) {
  const calls: Call[] = []
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (String(url).endsWith('/api/models')) return new Response(JSON.stringify({ models: MODELS }), { status: 200 })
    const body = JSON.parse(String(init?.body)) as Call
    calls.push(body)
    return handler(body.model)
  }))
  return calls
}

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

async function type(value: string) {
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!
    setter.call(box(), value)
    box().dispatchEvent(new Event('input', { bubbles: true }))
  })
}
async function click(el: HTMLElement) { await act(async () => { el.click() }); await flush() }

describe('MultiChatApp', () => {
  it('selects two models by default and asks each one in parallel', async () => {
    const calls = mockApi(model => new Response(JSON.stringify({ answer: `reply ${model}`, ms: 1200 }), { status: 200 }))
    await mount()
    expect(text()).toContain('Alpha')
    await type('hello')
    await click(sendBtn())
    expect(text()).toContain('reply m/a')
    expect(text()).toContain('reply m/b')
    expect(calls.map(c => c.model).sort()).toEqual(['m/a', 'm/b'])
    expect(calls.every(c => c.messages.at(-1)?.content === 'hello')).toBe(true)
  })

  it('lets the user add a model to the group, and one failure does not block the rest', async () => {
    mockApi(model => model === 'm/b'
      ? new Response(JSON.stringify({ error: 'مزدحم' }), { status: 502 })
      : new Response(JSON.stringify({ answer: `ok ${model}` }), { status: 200 }))
    await mount()
    await click(button('Gamma'))
    await type('q')
    await click(sendBtn())
    expect(text()).toContain('ok m/a')
    expect(text()).toContain('ok m/c')
    expect(text()).toContain('مزدحم')
  })

  it('keeps every model on its own side of the conversation for follow-ups', async () => {
    const calls = mockApi(model => new Response(JSON.stringify({ answer: `A-${model}` }), { status: 200 }))
    await mount()
    await type('first')
    await click(sendBtn())
    await type('second')
    await click(sendBtn())
    const followUp = calls.find(c => c.model === 'm/a' && c.messages.length === 3)!
    expect(followUp.messages.map(m => m.content)).toEqual(['first', 'A-m/a', 'second'])
  })

  it('cannot send when no model is selected', async () => {
    const calls = mockApi(() => new Response('{}', { status: 200 }))
    await mount()
    await click(button('مسح'))
    await type('x')
    expect(sendBtn().disabled).toBe(true)
    expect(calls.length).toBe(0)
  })

  it('pauses a model whose daily quota ran out and says when it will work again', async () => {
    mockApi(model => model === 'm/a'
      ? new Response(JSON.stringify({ error: 'انتهت الحصة', code: 'quota', retryAfter: 3 * 3600 + 20 * 60 }), { status: 502 })
      : new Response(JSON.stringify({ answer: `ok ${model}` }), { status: 200 }))
    await mount()
    await type('q')
    await click(sendBtn())
    expect(text()).toContain('سيعمل مجددًا بعد 3 ساعة و20 دقيقة')
    expect(text()).toContain('ok m/b')
    const alpha = button('Alpha')
    expect(alpha.disabled).toBe(true)
    expect(alpha.textContent).toContain('يعود بعد')
  })

  it('keeps the last conversation and can resume it after starting a new one', async () => {
    mockApi(model => new Response(JSON.stringify({ answer: `saved ${model}` }), { status: 200 }))
    await mount()
    await type('remember me')
    await click(sendBtn())
    expect(text()).toContain('saved m/a')
    await click(button('محادثة جديدة'))
    expect(text()).not.toContain('saved m/a')
    await click(button('متابعة آخر محادثة'))
    expect(text()).toContain('remember me')
    expect(text()).toContain('saved m/a')
  })
})
