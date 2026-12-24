export interface ModelInfo { id: string; label: string; maker: string; desc?: string; vision?: boolean }
export type Msg = { role: 'user' | 'assistant'; content: string; images?: string[] }

/** One thing the GitHub connector did in a turn. */
export interface GhStep {
  tool: 'list' | 'read' | 'write' | 'commit' | 'pr' | 'repo' | 'run' | 'status' | 'releases'
  /** file, branch, repository or workflow the step worked on */
  path: string
  ok: boolean
  /** short detail, e.g. the commit message or the run conclusion */
  note?: string
  /** commit, pull request, run or release page */
  url?: string
}

export interface GhRepo { full_name: string; private?: boolean; branch?: string }

export interface GhStatus { connected: boolean; needsReconnect?: boolean; login?: string; repo?: string; branch?: string; mode?: string; oauth?: boolean; updated?: string }

export interface CfStatus {
  connected: boolean
  needsReconnect?: boolean
  account?: string
  accountId?: string
  scopes?: string
  oauth?: boolean
  mode?: string
  updated?: string
}

/** One Worker on the connected Cloudflare account. */
export interface CfWorker { name: string; modified?: string; created?: string }
/** One Pages project on the connected Cloudflare account. */
export interface CfPage { name: string; domain?: string; updated?: string }
/** One KV namespace on the connected Cloudflare account. */
export interface CfKv { id: string; title: string }
/** The last deployment of one Worker. */
export interface CfDeploy { id?: string; created?: string; source?: string; author?: string; message?: string; versions?: number }

export interface Draft {
  status: 'loading' | 'done' | 'error'
  text?: string
  error?: string
  ms?: number
  retryAt?: number
}

export interface Answer {
  status: 'loading' | 'done' | 'error'
  phase?: 'drafting' | 'merging'
  text?: string
  error?: string
  retryAt?: number
  /** model that wrote the final text when several models worked together */
  mergedBy?: string
  /** models whose drafts were available */
  by?: string[]
  /** generated pictures, one per image model (data URLs); not persisted */
  images?: { id: string; src: string; prompt?: string }[]
  /** what the GitHub connector did, when the turn ran with it */
  steps?: GhStep[]
  /** a write waiting for the user's tap before it touches his account */
  pending?: { id: string; tool: string; title: string; detail: string }
}

export interface Turn {
  id: string
  prompt: string
  models: string[]
  drafts: Record<string, Draft>
  answer: Answer
  /** attached pictures (data URLs); not persisted */
  images?: string[]
  /** 'image' = the user asked to generate a picture */
  kind?: 'image'
  /** the turn ran through the GitHub connector */
  gh?: boolean
  /** repository the connector worked on */
  repo?: string
}

export interface Conversation {
  id: string
  title: string
  pinned: boolean
  projectId?: string
  updatedAt: number
  turns: Turn[]
}

export interface Project {
  id: string
  name: string
  createdAt: number
}

export type ThemePref = 'dark' | 'light' | 'system'
