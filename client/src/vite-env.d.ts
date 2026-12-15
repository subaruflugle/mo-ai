/// <reference types="vite/client" />

declare const __SERVER_PORT__: string

interface ImportMetaEnv {
  readonly VITE_CHAT_API_URL?: string
  readonly VITE_APP_BUILD?: string
  readonly VITE_SUPABASE_MVP?: string
  readonly VITE_SUPABASE_URL?: string
  readonly VITE_SUPABASE_ANON_KEY?: string
}
