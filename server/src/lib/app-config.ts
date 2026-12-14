import fs from 'node:fs';

// Single source of truth for the app's name: <repo>/app.config.json.
// The same file feeds the dashboard (Vite) and the Android build.
// Override at runtime with the APP_NAME / APP_SLUG env vars.
interface AppConfigFile { appName: string; appSlug: string; appId: string }

function readConfig(): AppConfigFile {
  // Same depth from both src/lib and dist/lib -> <repo>/app.config.json.
  const file = new URL('../../../app.config.json', import.meta.url);
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8')) as AppConfigFile;
  } catch {
    return { appName: 'App', appSlug: 'app', appId: 'com.example.app' };
  }
}

const config = readConfig();

/** Display name shown to people (UI text, messages). May contain any script. */
export const APP_NAME: string = process.env.APP_NAME?.trim() || config.appName;
/** ASCII identifier for HTTP headers and identifiers. */
export const APP_SLUG: string = process.env.APP_SLUG?.trim() || config.appSlug;
export const APP_ID: string = config.appId;
