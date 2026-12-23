export interface ModelInfo { id: string; label: string; maker: string; desc?: string; vision?: boolean }
export type Msg = { role: 'user' | 'assistant'; content: string; images?: string[] }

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
