import fs from 'node:fs'
import path from 'node:path'
import type { Plugin } from 'vite'

// index.html carries the token __APP_NAME__; swap it for the name in
// <repo>/app.config.json (or the APP_NAME env var) so the app name is a single variable.
export function appNamePlugin(): Plugin {
  const file = path.resolve(__dirname, '..', 'app.config.json')
  const name = (): string => {
    const fromEnv = process.env.APP_NAME?.trim()
    if (fromEnv) return fromEnv
    return (JSON.parse(fs.readFileSync(file, 'utf8')) as { appName: string }).appName
  }
  return {
    name: 'app-name-html-title',
    transformIndexHtml: html => html.split('__APP_NAME__').join(name()),
  }
}
