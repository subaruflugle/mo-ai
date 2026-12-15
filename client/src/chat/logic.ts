import type { Conversation, Msg, Turn } from './types'

/** Order in which models are asked to write the final merged answer. */
export const SYNTH_PRIORITY = [
  '@cf/openai/gpt-oss-120b',
  '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
  '@cf/qwen/qwen3.8-27b',
  '@cf/google/gemma-4-26b-a4b-it',
  '@cf/mistralai/mistral-small-3.1-24b-instruct',
  '@cf/meta/llama-4-scout-17b-16e-instruct',
  '@cf/zai-org/glm-4.7-flash',
]

const MAX_DRAFT_CHARS = 3500
const MAX_HISTORY_CHARS = 10_000

export function pickSynthesizers(available: string[]): string[] {
  const rank = (id: string) => { const i = SYNTH_PRIORITY.indexOf(id); return i === -1 ? 99 : i }
  return [...available].sort((a, b) => rank(a) - rank(b))
}

/** Each model only sees the shared conversation (user prompts + final answers), newest turns first by budget. */
export function historyMessages(turns: Turn[]): Msg[] {
  const out: Msg[] = []
  let chars = 0
  for (let i = turns.length - 1; i >= 0; i--) {
    const t = turns[i]
    if (t.answer.status !== 'done' || !t.answer.text) continue
    const size = t.prompt.length + t.answer.text.length
    if (chars + size > MAX_HISTORY_CHARS || out.length >= 12) break
    chars += size
    out.unshift({ role: 'user', content: t.prompt }, { role: 'assistant', content: t.answer.text })
  }
  return out
}

export function mergePrompt(question: string, drafts: string[]): string {
  const parts = drafts.map((d, i) => `--- المسودة ${i + 1} ---\n${d.length > MAX_DRAFT_CHARS ? d.slice(0, MAX_DRAFT_CHARS) + '…' : d}`)
  return [
    'أمامك سؤال المستخدم وعدة مسودات إجابة كتبتها نماذج ذكاء اصطناعي مختلفة.',
    'اكتب إجابة نهائية واحدة هي الأفضل: صحيحة وكاملة وواضحة. اجمع نقاط القوة في المسودات، وصحّح أي خطأ أو تعارض بينها، واحذف الحشو.',
    'اكتب بلغة المستخدم نفسها. لا تذكر المسودات ولا النماذج ولا أنك دمجت ردودًا.',
    '',
    'سؤال المستخدم:',
    question,
    '',
    ...parts,
  ].join('\n')
}

export function formatWait(ms: number, lang: 'ar' | 'en' = 'ar'): string {
  const mins = Math.max(1, Math.ceil(ms / 60000))
  const ar = lang === 'ar'
  if (mins < 60) return ar ? `${mins} دقيقة` : `${mins} min`
  const h = Math.floor(mins / 60)
  const m = mins % 60
  if (ar) return m ? `${h} ساعة و${m} دقيقة` : `${h} ساعة`
  return m ? `${h} h ${m} min` : `${h} h`
}

export function clockTime(ts: number, lang: 'ar' | 'en' = 'ar'): string {
  return new Date(ts).toLocaleTimeString(lang === 'ar' ? 'ar-EG' : 'en-US', { hour: 'numeric', minute: '2-digit' })
}

/** Next 00:00 UTC, when daily limits and the free allocation reset. */
export function nextUtcMidnight(now: number): number {
  const d = new Date(now)
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1)
}

export function titleFrom(prompt: string): string {
  const t = prompt.replace(/\s+/g, ' ').trim()
  return t.length > 40 ? t.slice(0, 40) + '…' : t
}

export function sortConversations(list: Conversation[]): { pinned: Conversation[]; recent: Conversation[] } {
  const byTime = [...list].sort((a, b) => b.updatedAt - a.updatedAt)
  return { pinned: byTime.filter(c => c.pinned), recent: byTime.filter(c => !c.pinned) }
}
