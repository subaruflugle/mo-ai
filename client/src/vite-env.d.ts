/// <reference types="vite/client" />

declare const __SERVER_PORT__: string

interface ImportMetaEnv {
  readonly VITE_CHAT_API_URL?: string
  readonly VITE_APP_BUILD?: string
}
