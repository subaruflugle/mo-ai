import fs from 'node:fs'
import path from 'node:path'
import type { CapacitorConfig } from '@capacitor/cli'

// App name / id come from <repo>/app.config.json (single source of truth).
const cfg = JSON.parse(
  fs.readFileSync(path.resolve(__dirname, '..', 'app.config.json'), 'utf8'),
) as { appName: string; appId: string }

const config: CapacitorConfig = {
  appId: process.env.APP_ID?.trim() || cfg.appId,
  appName: process.env.APP_NAME?.trim() || cfg.appName,
  webDir: 'dist',
  backgroundColor: '#1F1E1D',
  server: { androidScheme: 'https' },
  android: {
    // The server you connect to may be plain http on a LAN.
    allowMixedContent: true,
  },
}

export default config
