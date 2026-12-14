import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

// ALLOWED_ORIGINS: comma-separated list of origins allowed to call this function
// (e.g. "https://my-site.com,https://localhost,capacitor://localhost").
// Unset or "*" keeps it open to every origin. Set it with:
//   supabase secrets set ALLOWED_ORIGINS="https://my-site.com,https://localhost"
const allowedOrigins = (Deno.env.get('ALLOWED_ORIGINS') ?? '*').split(',').map(o => o.trim()).filter(Boolean)

function corsHeaders(request: Request): Record<string, string> {
  const origin = request.headers.get('origin')
  const allowAll = allowedOrigins.includes('*')
  return {
    'Access-Control-Allow-Origin': allowAll ? '*' : (origin && allowedOrigins.includes(origin) ? origin : allowedOrigins[0] ?? 'null'),
    'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info, x-provider-key',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Content-Type': 'application/json; charset=utf-8',
    'Vary': 'Origin',
  }
}

const MAX_MESSAGES = 16
const MAX_TOTAL_CHARS = 12_000
const MAX_PER_MINUTE = 12
const requestCounts = new Map<string, { count: number; resetAt: number }>()

function jsonResponse(headers: Record<string, string>, status: number, body: Record<string, unknown>): Response {
  return new Response(JSON.stringify(body), { status, headers })
}

// Fallback limiter (per function instance). Used only if the database limiter is unavailable,
// e.g. the migration has not been applied yet.
function consumeLocalRateLimit(userId: string): boolean {
  const now = Date.now()
  const entry = requestCounts.get(userId)
  if (!entry || entry.resetAt <= now) {
    requestCounts.set(userId, { count: 1, resetAt: now + 60_000 })
    if (requestCounts.size > 5_000) {
      for (const [id, value] of requestCounts) if (value.resetAt <= now) requestCounts.delete(id)
    }
    return true
  }
  if (entry.count >= MAX_PER_MINUTE) return false
  entry.count += 1
  return true
}

// Preferred limiter: shared, survives restarts (see supabase/migrations/*_chat_rate_limit.sql).
async function consumeRateLimit(projectUrl: string, anonKey: string, token: string, userId: string): Promise<boolean> {
  try {
    const userClient = createClient(projectUrl, anonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { headers: { Authorization: `Bearer ${token}` } },
    })
    const { data, error } = await userClient.rpc('consume_chat_rate_limit', {
      p_limit: MAX_PER_MINUTE,
      p_window_seconds: 60,
    })
    if (!error && typeof data === 'boolean') return data
    console.warn('rate limit rpc unavailable, using in-memory fallback:', error?.message)
  } catch (error) {
    console.warn('rate limit rpc failed, using in-memory fallback:', error instanceof Error ? error.message : error)
  }
  return consumeLocalRateLimit(userId)
}

Deno.serve(async (request: Request) => {
  const headers = corsHeaders(request)
  const json = (status: number, body: Record<string, unknown>) => jsonResponse(headers, status, body)
  if (request.method === 'OPTIONS') return new Response('ok', { headers })
  if (request.method !== 'POST') return json(405, { error: 'الطريقة غير مدعومة.' })

  const authorization = request.headers.get('authorization') ?? ''
  const token = authorization.match(/^Bearer\s+(.+)$/i)?.[1]
  const projectUrl = Deno.env.get('SUPABASE_URL')
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY') ?? Deno.env.get('SUPABASE_PUBLISHABLE_KEY')
  if (!token || !projectUrl || !anonKey) return json(401, { error: 'سجّل الدخول أولًا.' })

  const supabase = createClient(projectUrl, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
  const { data: userResult, error: authError } = await supabase.auth.getUser(token)
  if (authError || !userResult.user) return json(401, { error: 'انتهت جلسة الدخول. سجّل الدخول مجددًا.' })
  if (!(await consumeRateLimit(projectUrl, anonKey, token, userResult.user.id))) return json(429, { error: 'طلبات كثيرة خلال دقيقة واحدة. انتظر قليلًا ثم حاول مجددًا.' })

  const providerKey = request.headers.get('x-provider-key')?.trim()
  if (!providerKey || providerKey.length > 300) return json(400, { error: 'أدخل مفتاح OpenAI صالحًا.' })

  let body: { messages?: unknown; model?: unknown }
  try {
    body = await request.json()
  } catch {
    return json(400, { error: 'تعذّر قراءة الطلب.' })
  }
  if (!Array.isArray(body.messages) || body.messages.length < 1 || body.messages.length > MAX_MESSAGES) {
    return json(400, { error: `المحادثة يجب أن تحتوي من رسالة واحدة إلى ${MAX_MESSAGES} رسالة.` })
  }

  let totalChars = 0
  const messages: Array<{ role: 'user' | 'assistant'; content: string }> = []
  for (const raw of body.messages) {
    if (!raw || typeof raw !== 'object') return json(400, { error: 'صيغة الرسائل غير صالحة.' })
    const item = raw as Record<string, unknown>
    if ((item.role !== 'user' && item.role !== 'assistant') || typeof item.content !== 'string' || !item.content.trim()) {
      return json(400, { error: 'صيغة الرسائل غير صالحة.' })
    }
    totalChars += item.content.length
    messages.push({ role: item.role, content: item.content })
  }
  if (totalChars > MAX_TOTAL_CHARS) return json(413, { error: 'المحادثة طويلة جدًا. ابدأ محادثة جديدة أو اختصر الرسائل.' })

  const requestedModel = typeof body.model === 'string' ? body.model.trim() : 'gpt-4o-mini'
  const model = /^[A-Za-z0-9._:-]{1,80}$/.test(requestedModel) ? requestedModel : 'gpt-4o-mini'

  let upstream: Response
  try {
    upstream = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${providerKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ model, messages, max_completion_tokens: 700, stream: false }),
      signal: AbortSignal.timeout(90_000),
    })
  } catch {
    return json(502, { error: 'تعذّر الاتصال بمزوّد الذكاء الاصطناعي.' })
  }

  if (!upstream.ok) {
    let providerMessage = `خطأ من OpenAI (HTTP ${upstream.status}).`
    try {
      const errorBody = await upstream.json() as { error?: { message?: string } }
      const message = errorBody.error?.message
      if (typeof message === 'string') providerMessage = message.slice(0, 400)
    } catch { /* retain a generic provider error */ }
    return json(502, { error: providerMessage })
  }

  try {
    const result = await upstream.json() as { choices?: Array<{ message?: { content?: unknown } }> }
    const answer = result.choices?.[0]?.message?.content
    if (typeof answer !== 'string') return json(502, { error: 'لم يرجع المزوّد نصًا صالحًا.' })
    return json(200, { answer })
  } catch {
    return json(502, { error: 'تعذّر قراءة ردّ المزوّد.' })
  }
})
