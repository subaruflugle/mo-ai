import fs from 'node:fs'
import path from 'node:path'
import type { Plugin } from 'vite'

// Locale files carry the literal token __APP_NAME__; swap it for the name in
// <repo>/app.config.json (or the APP_NAME env var) at build/test time so the
// app name is a single variable.
export function appNamePlugin(): Plugin {
  const file = path.resolve(__dirname, '..', 'app.config.json')
  const name = (): string => {
    const fromEnv = process.env.APP_NAME?.trim()
    if (fromEnv) return fromEnv
    return (JSON.parse(fs.readFileSync(file, 'utf8')) as { appName: string }).appName
  }
  return {
    name: 'app-name-locale-json',
    enforce: 'pre',
    transform(code, id) {
      if (!/\/i18n\/locales\/[^/]+\.json(\?|$)/.test(id.replace(/\\/g, '/'))) return null
      return { code: code.split('__APP_NAME__').join(JSON.stringify(name()).slice(1, -1)), map: null }
    },
  }
}
