/**
 * Camada de LLM — abstrai o provedor (Groq, OpenAI ou Anthropic).
 * ─────────────────────────────────────────────────────────────────────────────
 * Detecta automaticamente qual chave está configurada no ambiente:
 *   ANTHROPIC_API_KEY  → usa Claude (modelo em ANTHROPIC_MODEL, default haiku)
 *   OPENAI_API_KEY     → usa GPT   (modelo em OPENAI_MODEL, default gpt-4o-mini)
 *   GROQ_API_KEY       → usa Groq (GRATUITO, compatível com OpenAI;
 *                        modelo em GROQ_MODEL, default openai/gpt-oss-20b)
 * Se NENHUMA chave existir, retorna null → o chamador cai no modo determinístico.
 */

export interface LlmResult {
  text: string;
  provider: 'anthropic' | 'openai' | 'groq';
}

export function llmConfigured(): boolean {
  return !!(process.env.ANTHROPIC_API_KEY || process.env.OPENAI_API_KEY || process.env.GROQ_API_KEY);
}

const LLM_TIMEOUT_MS = 3800;
const TOTAL_CHAT_BUDGET_MS = 6800;

async function fetchWithTimeout(url: string, init: RequestInit, timeoutMs = LLM_TIMEOUT_MS): Promise<Response> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: ctrl.signal });
  } finally {
    clearTimeout(timer);
  }
}

// Formato OpenAI-compatível (usado por OpenAI e Groq).
async function chatOpenAiCompat(
  provider: 'openai' | 'groq',
  url: string,
  key: string,
  model: string,
  system: string,
  user: string,
  timeoutMs = LLM_TIMEOUT_MS,
): Promise<LlmResult | null> {
  try {
    const res = await fetchWithTimeout(url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model,
        temperature: 0.2,
        max_tokens: 700,
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: user },
        ],
      }),
    }, timeoutMs);
    if (!res.ok) {
      console.error(`[llm:${provider}] falha`, res.status, await res.text().catch(() => ''));
      return null;
    }
    const data = await res.json();
    const text = data?.choices?.[0]?.message?.content?.trim();
    return text ? { text, provider } : null;
  } catch (err) {
    console.error(`[llm:${provider}] erro ou timeout`, err);
    return null;
  }
}

async function chatAnthropic(
  key: string,
  system: string,
  user: string,
  timeoutMs = LLM_TIMEOUT_MS,
): Promise<LlmResult | null> {
  try {
    const model = process.env.ANTHROPIC_MODEL || 'claude-3-5-haiku-20241022';
    const res = await fetchWithTimeout('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'x-api-key': key,
        'anthropic-version': '2023-06-01',
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        model,
        max_tokens: 700,
        temperature: 0.2,
        system,
        messages: [{ role: 'user', content: user }],
      }),
    }, timeoutMs);
    if (!res.ok) {
      console.error('[llm:anthropic] falha', res.status, await res.text().catch(() => ''));
      return null;
    }
    const data = await res.json();
    const text = data?.content?.[0]?.text?.trim();
    return text ? { text, provider: 'anthropic' } : null;
  } catch (err) {
    console.error('[llm:anthropic] erro ou timeout', err);
    return null;
  }
}

// Tenta os provedores configurados dentro de um orçamento de tempo seguro (evita 504 na Vercel).
export async function chat(system: string, user: string): Promise<LlmResult | null> {
  const anthropicKey = process.env.ANTHROPIC_API_KEY;
  const openaiKey = process.env.OPENAI_API_KEY;
  const groqKey = process.env.GROQ_API_KEY;
  const deadline = Date.now() + TOTAL_CHAT_BUDGET_MS;
  const remaining = () => Math.max(0, Math.min(LLM_TIMEOUT_MS, deadline - Date.now()));

  if (anthropicKey && remaining() > 800) {
    const r = await chatAnthropic(anthropicKey, system, user, remaining());
    if (r) return r;
  }
  if (openaiKey && remaining() > 800) {
    const r = await chatOpenAiCompat(
      'openai',
      'https://api.openai.com/v1/chat/completions',
      openaiKey,
      process.env.OPENAI_MODEL || 'gpt-4o-mini',
      system,
      user,
      remaining(),
    );
    if (r) return r;
  }
  if (groqKey && remaining() > 800) {
    const r = await chatOpenAiCompat(
      'groq',
      'https://api.groq.com/openai/v1/chat/completions',
      groqKey,
      process.env.GROQ_MODEL || 'llama-3.3-70b-versatile',
      system,
      user,
      remaining(),
    );
    if (r) return r;
  }
  return null;
}
