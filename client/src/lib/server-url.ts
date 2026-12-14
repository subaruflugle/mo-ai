import { Capacitor } from '@capacitor/core'

// In the Android app the dashboard is bundled in the APK, while the API lives on
// a server the user runs. That server's address is entered once and stored here.
const KEY = 'app_server_url'

export const isNativeApp = (): boolean => {
  try { return Capacitor.isNativePlatform() } catch { return false }
}

export function normalizeServerUrl(input: string): string | null {
  let v = input.trim()
  if (!v) return null
  if (!/^https?:\/\//i.test(v)) v = `http://${v}`
  try {
    const u = new URL(v)
    return `${u.protocol}//${u.host}${u.pathname.replace(/\/+$/, '')}`
  } catch {
    return null
  }
}

export function getServerUrl(): string | null {
  try { return localStorage.getItem(KEY) } catch { return null }
}

export function setServerUrl(url: string): void {
  try { localStorage.setItem(KEY, url) } catch { /* ignore */ }
}

export function clearServerUrl(): void {
  try { localStorage.removeItem(KEY) } catch { /* ignore */ }
}
