// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('@capacitor/core', () => ({ Capacitor: { isNativePlatform: () => true }, registerPlugin: () => ({}) }))

const release = (tag: string, assets = [{ name: 'mo-ai.apk', browser_download_url: 'https://github.com/x/y/releases/download/t/mo-ai.apk' }]) =>
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ tag_name: tag, body: 'notes', assets }), { status: 200 })))

async function load(build: string) {
  vi.stubEnv('VITE_APP_BUILD', build)
  vi.resetModules()
  return import('./updater')
}
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs() })

describe('checkForUpdate', () => {
  it('returns the release when it is newer than this build', async () => {
    release('v1.0.12')
    const { checkForUpdate } = await load('10')
    expect(await checkForUpdate()).toMatchObject({ build: 12, name: '1.0.12' })
  })
  it('returns null when up to date, without an apk, or offline', async () => {
    release('v1.0.10')
    expect(await (await load('10')).checkForUpdate()).toBeNull()
    release('v1.0.99', [])
    expect(await (await load('10')).checkForUpdate()).toBeNull()
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('offline') }))
    expect(await (await load('10')).checkForUpdate()).toBeNull()
  })
  it('never checks in dev builds (no build number)', async () => {
    release('v1.0.99')
    expect(await (await load('')).checkForUpdate()).toBeNull()
  })
})
