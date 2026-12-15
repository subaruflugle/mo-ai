import config from '../../../app.config.json'

// Single source of truth for the app's name: <repo>/app.config.json.
// Change it there and rebuild (see scripts/set-app-name.mjs for Android).
export const APP_NAME: string = config.appName
export const APP_SLUG: string = config.appSlug
export const APP_ID: string = config.appId
export const GITHUB_REPO: string = config.githubRepo
