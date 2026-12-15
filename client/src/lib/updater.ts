import { Capacitor, registerPlugin } from '@capacitor/core'
import { GITHUB_REPO } from './app-config'

interface ApkUpdaterPlugin {
  download(options: { url: string }): Promise<void>
  install(): Promise<void>
  addListener(event: 'progress', cb: (e: { percent: number }) => void): Promise<{ remove: () => Promise<void> }>
}
export const ApkUpdater = registerPlugin<ApkUpdaterPlugin>('ApkUpdater')

export const CURRENT_BUILD = Number(import.meta.env.VITE_APP_BUILD ?? 0) || 0

export interface UpdateInfo { build: number; name: string; url: string; notes: string }

export const canSelfUpdate = () => Capacitor.isNativePlatform() && CURRENT_BUILD > 0

/** Returns the newest release when it is newer than this build, otherwise null (also when offline). */
export async function checkForUpdate(): Promise<UpdateInfo | null> {
  if (!canSelfUpdate()) return null
  try {
    const res = await fetch(`https://api.github.com/repos/${GITHUB_REPO}/releases/latest`, { headers: { Accept: 'application/vnd.github+json' } })
    if (!res.ok) return null
    const rel = await res.json() as { tag_name?: string; name?: string; body?: string; assets?: Array<{ name: string; browser_download_url: string }> }
    const build = Number(/(\d+)$/.exec(rel.tag_name ?? '')?.[1] ?? 0)
    const apk = rel.assets?.find(a => a.name.endsWith('.apk'))
    if (!apk || build <= CURRENT_BUILD) return null
    return { build, name: (rel.tag_name ?? '').replace(/^v/, ''), url: apk.browser_download_url, notes: (rel.body ?? '').trim() }
  } catch {
    return null
  }
}
