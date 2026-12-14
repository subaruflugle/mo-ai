// Anonymous multi-model chat API on Cloudflare Workers AI (no accounts, no keys).
//   GET  /api/models  -> list of available models
//   POST /api/chat    -> { model, messages: [{role, content}] }  ->  { model, answer, ms }
// The client sends one request per selected model, in parallel, so each answer shows up as soon as it is ready.

const MODELS = [
  { id: '@cf/google/gemma-4-26b-a4b-it', label: 'Gemma 4', maker: 'Google' },
  { id: '@cf/meta/llama-3.3-70b-instruct-fp8-fast', label: 'Llama 3.3 70B', maker: 'Meta' },
  { id: '@cf/qwen/qwen3.8-27b', label: 'Qwen 3.8', maker: 'Alibaba' },
  { id: '@cf/mistralai/mistral-small-3.1-24b-instruct', label: 'Mistral Small 3.1', maker: 'Mistral' },
  { id: '@cf/openai/gpt-oss-120b', label: 'GPT-OSS 120B', maker: 'OpenAI' },
  { id: '@cf/zai-org/glm-4.7-flash', label: 'GLM 4.7 Flash', maker: 'Z.ai' },
  { id: '@cf/meta/llama-4-scout-17b-16e-instruct', label: 'Llama 4 Scout', maker: 'Meta' },
];

const MAX_MESSAGES = 20;
const MAX_CHARS = 16000;
const MAX_TOKENS = 1500;
const PER_MINUTE = 40;          // requests per IP per minute (best effort, per isolate)
const TIMEOUT_MS = 90000;
const SYSTEM = 'أنت مساعد ذكي. أجب بلغة المستخدم نفسها بوضوح وإيجاز.';

const hits = new Map();

// Returns 0 when allowed, otherwise the seconds until this IP may call again.
function waitSeconds(ip) {
  const now = Date.now();
  const e = hits.get(ip);
  if (!e || e.resetAt <= now) {
    hits.set(ip, { count: 1, resetAt: now + 60000 });
    if (hits.size > 5000) for (const [k, v] of hits) if (v.resetAt <= now) hits.delete(k);
    return 0;
  }
  e.count += 1;
  return e.count <= PER_MINUTE ? 0 : Math.max(1, Math.ceil((e.resetAt - now) / 1000));
}

// The Workers AI free allocation resets every day at 00:00 UTC.
function secondsUntilUtcMidnight() {
  const now = new Date();
  const next = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1);
  return Math.max(1, Math.ceil((next - now.getTime()) / 1000));
}

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'content-type',
  'Access-Control-Max-Age': '86400',
};

function json(data, status, retryAfter) {
  const headers = Object.assign({ 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, CORS);
  if (retryAfter) headers['Retry-After'] = String(retryAfter);
  return new Response(JSON.stringify(data), { status: status || 200, headers: headers });
}

function extractText(res) {
  const msg = res && res.choices && res.choices[0] && res.choices[0].message;
  let text = msg && typeof msg.content === 'string' ? msg.content : (res && typeof res.response === 'string' ? res.response : '');
  return text.replace(/<think>[\s\S]*?<\/think>/g, '').trim();
}

// code: quota = free daily allocation used up, busy = no capacity right now, timeout, error.
// retryAfter (seconds) tells the app when the model should work again.
function classify(err) {
  const m = String((err && err.message) || err);
  if (/daily free allocation|4006|neurons/i.test(m)) {
    return { code: 'quota', retryAfter: secondsUntilUtcMidnight(), error: 'انتهت الحصة المجانية اليومية لهذا النموذج.' };
  }
  if (/capacity|overloaded|3040/i.test(m)) {
    return { code: 'busy', retryAfter: 60, error: 'النموذج مزدحم الآن.' };
  }
  if (/timeout/i.test(m)) {
    return { code: 'timeout', retryAfter: 0, error: 'استغرق النموذج وقتًا طويلًا.' };
  }
  return { code: 'error', retryAfter: 0, error: 'تعذّر الحصول على رد من هذا النموذج.' };
}

async function handleChat(request, env) {
  const ip = request.headers.get('cf-connecting-ip') || 'unknown';
  const wait = waitSeconds(ip);
  if (wait) return json({ error: 'طلبات كثيرة خلال دقيقة.', code: 'rate', retryAfter: wait }, 429, wait);

  let body;
  try { body = await request.json(); } catch (e) { return json({ error: 'تعذّر قراءة الطلب.' }, 400); }

  const model = MODELS.find(function (m) { return m.id === body.model; });
  if (!model) return json({ error: 'نموذج غير معروف.' }, 400);
  if (!Array.isArray(body.messages) || body.messages.length < 1 || body.messages.length > MAX_MESSAGES) {
    return json({ error: 'عدد الرسائل غير صالح.' }, 400);
  }

  let total = 0;
  const messages = [{ role: 'system', content: SYSTEM }];
  for (const raw of body.messages) {
    if (!raw || (raw.role !== 'user' && raw.role !== 'assistant') || typeof raw.content !== 'string' || !raw.content.trim()) {
      return json({ error: 'صيغة الرسائل غير صالحة.' }, 400);
    }
    total += raw.content.length;
    messages.push({ role: raw.role, content: raw.content });
  }
  if (total > MAX_CHARS) return json({ error: 'المحادثة طويلة جدًا. ابدأ محادثة جديدة.' }, 413);

  const started = Date.now();
  try {
    const res = await Promise.race([
      env.AI.run(model.id, { messages: messages, max_tokens: MAX_TOKENS }),
      new Promise(function (_, reject) { setTimeout(function () { reject(new Error('timeout')); }, TIMEOUT_MS); }),
    ]);
    const answer = extractText(res);
    if (!answer) return json({ error: 'لم يُرجع النموذج ردًا. جرّب مرة أخرى.' }, 502);
    return json({ model: model.id, answer: answer, ms: Date.now() - started });
  } catch (e) {
    const info = classify(e);
    return json(info, 502, info.retryAfter);
  }
}

export default {
  async fetch(request, env) {
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
    const url = new URL(request.url);
    if (url.pathname === '/api/models' && request.method === 'GET') return json({ models: MODELS });
    if (url.pathname === '/api/chat' && request.method === 'POST') return handleChat(request, env);
    if (url.pathname === '/') return new Response('ok', { headers: CORS });
    return json({ error: 'غير موجود.' }, 404);
  },
};
