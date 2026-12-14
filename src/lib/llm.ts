/**
 * Camada de LLM — abstrai o provedor (Groq, OpenAI ou Anthropic).
 * ─────────────────────────────────────────────────────────────────────────────
 * Detecta automaticamente qual chave está configurada no ambiente:
 *   GROQ_API_KEY       → usa Groq (GRATUITO e rápido, compatível com OpenAI;
 *                        modelo em GROQ_MODEL, default llama-3.3-70b-versatile)
 *   OPENAI_API_KEY     → usa GPT   (modelo em OPENAI_MODEL, default gpt-4o-mini)
 *   ANTHROPIC_API_KEY  → usa Claude (modelo em ANTHROPIC_MODEL, default claude-3-5-haiku-latest)
 * Se NENHUMA chave existir ou todas falharem, retorna null (sem expor segredos).
 */

export interface LlmResult {
  text: string;
  provider: 'anthropic' | 'openai' | 'groq';
}

export type LlmFailCode =
  | 'sem_chave'
  | 'timeout'
  | 'autenticacao'
  | 'cota_ou_limite'
  | 'modelo_invalido'
  | 'erro_provedor';

export interface LlmChatOutcome {
  result: LlmResult | null;
  failCode: LlmFailCode | null;
}

function cleanEnvKey(v?: string): string {
  return (v || '').trim().replace(/^["']|["']$/g, '');
}

export function llmConfigured(): boolean {
  return !!(
    cleanEnvKey(process.env.GROQ_API_KEY) ||
    cleanEnvKey(process.env.OPENAI_API_KEY) ||
    cleanEnvKey(process.env.ANTHROPIC_API_KEY)
  );
}

const DEFAULT_TIMEOUT_MS = 5500;
const DEFAULT_TOTAL_BUDGET_MS = 11000;

async function fetchWithTimeout(url: string, init: RequestInit, timeoutMs: number): Promise<Response> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: ctrl.signal });
  } finally {
    clearTimeout(timer);
  }
}

function classifyHttpStatus(status: number): LlmFailCode {
  if (status === 401 || status === 403) return 'autenticacao';
  if (status === 429) return 'cota_ou_limite';
  if (status === 400 || status === 404) return 'modelo_invalido';
  return 'erro_provedor';
}

// Formato OpenAI-compatível (usado por Groq e OpenAI).
async function chatOpenAiCompat(
  provider: 'openai' | 'groq',
  url: string,
  key: string,
  model: string,
  system: string,
  user: string,
  timeoutMs: number,
): Promise<{ result: LlmResult | null; failCode: LlmFailCode | null; status?: number }> {
  try {
    const res = await fetchWithTimeout(
      url,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${key}`,
          'Content-Type': 'application/json',
          'User-Agent': 'SynapseCRM/1.0',
        },
        body: JSON.stringify({
          model,
          temperature: 0.2,
          max_tokens: 700,
          messages: [
            { role: 'system', content: system },
            { role: 'user', content: user },
          ],
        }),
      },
      timeoutMs,
    );
    if (!res.ok) {
      // Loga apenas código HTTP e provedor — nunca imprime chave ou cabeçalho.
      console.warn(`[llm:${provider}] HTTP ${res.status} (model=${model})`);
      return { result: null, failCode: classifyHttpStatus(res.status), status: res.status };
    }
    const data = await res.json();
    const text = data?.choices?.[0]?.message?.content?.trim();
    return text ? { result: { text, provider }, failCode: null } : { result: null, failCode: 'erro_provedor' };
  } catch (err) {
    const isAbort = err instanceof Error && err.name === 'AbortError';
    console.warn(`[llm:${provider}] ${isAbort ? 'timeout' : 'network error'} (model=${model})`);
    return { result: null, failCode: isAbort ? 'timeout' : 'erro_provedor' };
  }
}

async function chatAnthropic(
  key: string,
  model: string,
  system: string,
  user: string,
  timeoutMs: number,
): Promise<{ result: LlmResult | null; failCode: LlmFailCode | null; status?: number }> {
  try {
    const res = await fetchWithTimeout(
      'https://api.anthropic.com/v1/messages',
      {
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
      },
      timeoutMs,
    );
    if (!res.ok) {
      console.warn(`[llm:anthropic] HTTP ${res.status} (model=${model})`);
      return { result: null, failCode: classifyHttpStatus(res.status), status: res.status };
    }
    const data = await res.json();
    const text = data?.content?.[0]?.text?.trim();
    return text ? { result: { text, provider: 'anthropic' }, failCode: null } : { result: null, failCode: 'erro_provedor' };
  } catch (err) {
    const isAbort = err instanceof Error && err.name === 'AbortError';
    console.warn(`[llm:anthropic] ${isAbort ? 'timeout' : 'network error'} (model=${model})`);
    return { result: null, failCode: isAbort ? 'timeout' : 'erro_provedor' };
  }
}

/**
 * Executa a chamada ao LLM tentando os provedores configurados com diagnóstico seguro.
 * Prioriza Groq (gratuito e de baixa latência) e Anthropic antes de OpenAI, com fallback de modelo
 * caso uma env var de modelo esteja descontinuada.
 */
export async function chatWithDiagnostics(
  system: string,
  user: string,
  opts?: { timeoutMs?: number; totalBudgetMs?: number },
): Promise<LlmChatOutcome> {
  const groqKey = cleanEnvKey(process.env.GROQ_API_KEY);
  const anthropicKey = cleanEnvKey(process.env.ANTHROPIC_API_KEY);
  const openaiKey = cleanEnvKey(process.env.OPENAI_API_KEY);

  if (!groqKey && !anthropicKey && !openaiKey) {
    return { result: null, failCode: 'sem_chave' };
  }

  const perCallTimeout = opts?.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const totalBudget = opts?.totalBudgetMs ?? DEFAULT_TOTAL_BUDGET_MS;
  const deadline = Date.now() + totalBudget;
  const remaining = () => Math.max(0, Math.min(perCallTimeout, deadline - Date.now()));

  let lastFail: LlmFailCode = 'erro_provedor';

  if (groqKey && remaining() > 800) {
    const configuredModel = cleanEnvKey(process.env.GROQ_MODEL) || 'llama-3.3-70b-versatile';
    let attempt = await chatOpenAiCompat(
      'groq',
      'https://api.groq.com/openai/v1/chat/completions',
      groqKey,
      configuredModel,
      system,
      user,
      remaining(),
    );
    if (attempt.result) return { result: attempt.result, failCode: null };
    if (attempt.failCode) lastFail = attempt.failCode;

    // Se o modelo configurado no ambiente foi descontinuado/inválido, tenta modelo padrão estável da Groq.
    if (attempt.failCode === 'modelo_invalido' && configuredModel !== 'llama-3.3-70b-versatile' && remaining() > 800) {
      attempt = await chatOpenAiCompat(
        'groq',
        'https://api.groq.com/openai/v1/chat/completions',
        groqKey,
        'llama-3.3-70b-versatile',
        system,
        user,
        remaining(),
      );
      if (attempt.result) return { result: attempt.result, failCode: null };
      if (attempt.failCode) lastFail = attempt.failCode;
    }
  }

  if (anthropicKey && remaining() > 800) {
    const configuredModel = cleanEnvKey(process.env.ANTHROPIC_MODEL) || 'claude-3-5-haiku-latest';
    const attempt = await chatAnthropic(anthropicKey, configuredModel, system, user, remaining());
    if (attempt.result) return { result: attempt.result, failCode: null };
    if (attempt.failCode) lastFail = attempt.failCode;
  }

  if (openaiKey && remaining() > 800) {
    const configuredModel = cleanEnvKey(process.env.OPENAI_MODEL) || 'gpt-4o-mini';
    const attempt = await chatOpenAiCompat(
      'openai',
      'https://api.openai.com/v1/chat/completions',
      openaiKey,
      configuredModel,
      system,
      user,
      remaining(),
    );
    if (attempt.result) return { result: attempt.result, failCode: null };
    if (attempt.failCode) lastFail = attempt.failCode;
  }

  return { result: null, failCode: lastFail };
}

// Tenta os provedores configurados em ordem; retorna null se nenhum responder.
export async function chat(
  system: string,
  user: string,
  opts?: { timeoutMs?: number; totalBudgetMs?: number },
): Promise<LlmResult | null> {
  const { result } = await chatWithDiagnostics(system, user, opts);
  return result;
}
