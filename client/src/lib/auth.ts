import { loadToken, loadUser, saveToken, saveUser } from '../chat/store'

export type Account = { username: string; admin: boolean }

let token = loadToken()

export function setToken(value: string) {
  token = value
  saveToken(value)
}
export function getToken() { return token }

/** Headers for an authenticated request. */
export function authHeaders(extra?: Record<string, string>): Record<string, string> {
  const base: Record<string, string> = { ...(extra ?? {}) }
  if (token) base.Authorization = `Bearer ${token}`
  return base
}

export function currentAccount(): Account | null { return loadUser() }
export function storeAccount(account: Account | null) { saveUser(account) }

/** Forgets the session on this device (the server session is dropped separately). */
export function signOutLocal() {
  token = ''
  saveToken('')
  saveUser(null)
}
