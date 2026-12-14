#!/usr/bin/env node
// Writes the app name from app.config.json (or the APP_NAME env var) into the
// Android project, so the installed app's label follows the single variable.
//
//   1. edit app.config.json  ->  "appName": "Whatever you want"
//   2. npm run android:name   (CI does this automatically before building)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cfg = JSON.parse(fs.readFileSync(path.join(root, 'app.config.json'), 'utf8'));
const name = (process.env.APP_NAME || cfg.appName || '').trim();
if (!name) { console.error('appName is empty in app.config.json'); process.exit(1); }

const esc = (s) => s
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/'/g, "\\'").replace(/"/g, '\\"');

const file = path.join(root, 'client/android/app/src/main/res/values/strings.xml');
if (!fs.existsSync(file)) {
  console.error('Android project not found. Run: npm run build -w client && npx cap add android (inside client/)');
  process.exit(1);
}
let xml = fs.readFileSync(file, 'utf8');
for (const key of ['app_name', 'title_activity_main']) {
  xml = xml.replace(new RegExp(`(<string name="${key}">)[^<]*(</string>)`), `$1${esc(name)}$2`);
}
fs.writeFileSync(file, xml);
console.log(`Android app name set to: ${name}`);
