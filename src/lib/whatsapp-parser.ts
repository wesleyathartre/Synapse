/**
 * Parser estruturado de mensagens do WhatsApp (Degrau 1).
 * ─────────────────────────────────────────────────────────────────────────────
 * Extrai nome, telefone, produto/ramo, quantidade, valor citado e prazo citado
 * usando a camada de LLM existente, com fallback determinístico caso a IA
 * esteja indisponível ou não configurada. Nunca inventa preço.
 */

import { chat, llmConfigured } from '@/lib/llm';
import type { SegmentCode } from '@/lib/segment';

export interface CatalogItem {
  code: string;
  label: string;
  description?: string | null;
}

export interface ParsedWhatsAppDraft {
  nome: string;
  telefone: string;
  produtoTexto: string;
  produtoCodigo: string;
  quantidade: number | null;
  valorCitado: number | null;
  prazoCitado: string;
}

export interface ParseWhatsAppResult {
  draft: ParsedWhatsAppDraft;
  usedAI: boolean;
  fallbackNotice: string | null;
}

function normalizeStr(s: string): string {
  return s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

function parseBrazilianNumber(raw: string): number | null {
  const cleaned = raw.trim().replace(/\s+/g, '');
  if (!cleaned) return null;
  // Ex.: "1.500,50" -> "1500.50"; "1.000" -> "1000"; "1500,5" -> "1500.5"
  let normalized = cleaned;
  if (cleaned.includes(',') && cleaned.includes('.')) {
    normalized = cleaned.replace(/\./g, '').replace(',', '.');
  } else if (cleaned.includes(',')) {
    normalized = cleaned.replace(',', '.');
  } else if (/^\d{1,3}(\.\d{3})+$/.test(cleaned)) {
    normalized = cleaned.replace(/\./g, '');
  }
  const n = Number(normalized);
  return Number.isFinite(n) && n > 0 ? n : null;
}

const PHONE_RE = /(?:\+?55\s*)?(?:\(?\d{2}\)?[\s.-]*)?(?:9\d{4}|\d{4})[-.\s]?\d{4}/;
const MONEY_RE = /(?:r\$\s*([\d.,]+)|([\d.,]+)\s*reais\b)/i;

function extractPhone(text: string, hintPhone?: string): string {
  const hint = (hintPhone || '').trim();
  if (hint) return hint;
  const match = text.match(PHONE_RE);
  if (!match) return '';
  const digits = match[0].replace(/\D/g, '');
  return digits.length >= 8 ? match[0].trim() : '';
}

function extractName(text: string, hintName?: string): string {
  const hint = (hintName || '').trim();
  if (hint) return hint;

  // Formato exportação WhatsApp: "[14/12, 10:15] João Silva: ..." ou "14/12/2026 10:15 - João Silva:"
  const waExport = text.match(/(?:\]\s*|^\d{1,2}\/\d{1,2}(?:\/\d{2,4})?[^-\n]*-\s*)([A-ZÀ-Ú][^\n:]{1,45}):/m);
  if (waExport?.[1]) {
    const candidate = waExport[1].trim();
    if (!/\d{4}/.test(candidate)) return candidate;
  }

  // Padrões comuns: "meu nome é João", "sou a Maria", "aqui é o Carlos da Loja X"
  const intro = text.match(
    /(?:meu nome [eé]|me chamo|aqui [eé]\s+(?:o|a)?|sou\s+(?:o|a)?)\s+([A-ZÀ-Úa-zà-ú][A-ZÀ-Úa-zà-ú]*(?:\s+[A-ZÀ-Úa-zà-ú][A-ZÀ-Úa-zà-ú]*){0,2})/i,
  );
  if (intro?.[1]) {
    const cleaned = intro[1].replace(/\b(da|de|do|das|dos|quero|gostaria|preciso)$/i, '').trim();
    if (cleaned.length >= 2) {
      return cleaned.replace(/\b\w/g, (c) => c.toUpperCase());
    }
  }

  return '';
}

function extractExplicitMoney(text: string): number | null {
  const m = text.match(MONEY_RE);
  if (!m) return null;
  const numStr = m[1] || m[2] || '';
  const val = parseBrazilianNumber(numStr);
  return val !== null && val > 0 ? Math.round(val * 100) / 100 : null;
}

function extractQuantity(text: string): number | null {
  // Remove telefone, dinheiro e datas para não confundir dígitos com quantidade.
  const scrubbed = normalizeStr(text)
    .replace(/(?:\+?55\s*)?(?:\(?\d{2}\)?[\s.-]*)?(?:9\d{4}|\d{4})[-.\s]?\d{4}/g, ' ')
    .replace(/r\$\s*[\d.,]+/g, ' ')
    .replace(/[\d.,]+\s*reais\b/g, ' ')
    .replace(/\b\d{1,2}\/\d{1,2}(?:\/\d{2,4})?\b/g, ' ')
    .replace(/\b\d{1,2}[:h]\d{2}\b/g, ' ');

  // Ex.: "2 mil", "1,5 mil"
  const numMil = scrubbed.match(/\b(\d+(?:[.,]\d+)?)\s*mil\b/);
  if (numMil?.[1]) {
    const base = parseBrazilianNumber(numMil[1]);
    if (base) return Math.round(base * 1000);
  }

  // Palavras numéricas comuns em pedidos ("mil caixas", "duas mil", "quinhentas")
  const wordPairs: [RegExp, number][] = [
    [/\bdez\s+mil\b/, 10000],
    [/\bcinco\s+mil\b/, 5000],
    [/\bquatro\s+mil\b/, 4000],
    [/\btres\s+mil\b/, 3000],
    [/\bduas\s+mil\b|\bdois\s+mil\b/, 2000],
    [/\b(?:um\s+)?mil\b|\bmilheiro\b/, 1000],
    [/\bnovecent[oa]s\b/, 900],
    [/\boitocent[oa]s\b/, 800],
    [/\bsetecent[oa]s\b/, 700],
    [/\bseiscent[oa]s\b/, 600],
    [/\bquinhent[oa]s\b/, 500],
    [/\bquatrocent[oa]s\b/, 400],
    [/\btrezent[oa]s\b/, 300],
    [/\bduzent[oa]s\b/, 200],
    [/\bcem\b/, 100],
    [/\bcinquenta\b/, 50],
  ];
  for (const [re, qty] of wordPairs) {
    if (re.test(scrubbed)) return qty;
  }

  // Número explícito perto de contexto ou isolado (ex.: "1000", "1.000 caixas", "500 un")
  const digitsMatch = scrubbed.match(/\b(\d{1,3}(?:\.\d{3})+|\d{1,6})\b/);
  if (digitsMatch?.[1]) {
    const n = parseBrazilianNumber(digitsMatch[1]);
    // Evita anos isolados tipo 2025/2026/2027 sem contexto se houver outro jeito, mas aceita quantidades válidas
    if (n && n <= 1_000_000) return Math.round(n);
  }

  return null;
}

function extractDeadline(text: string): string {
  const m = text.match(
    /(?:(?:para|pra|at[eé]|entrega(?:\s+em)?|preciso(?:\s+para)?)\s+)?((?:hoje|amanh[ãa]|(?:na\s+)?(?:segunda|ter[çc]a|quarta|quinta|sexta|s[áa]bado|domingo)(?:-feira)?|semana que vem|pr[óo]xima semana|este m[êe]s|esse m[êe]s|dia\s+\d{1,2}(?:\/\d{1,2})?|\d{1,2}\/\d{1,2}(?:\/\d{2,4})?|em\s+\d+\s*(?:dias?|semanas?|horas?)))/i,
  );
  if (m?.[1]) return m[1].trim();
  if (/\burgente\b|\bcom urg[êe]ncia\b/i.test(text)) return 'Urgente';
  return '';
}

function matchProductFromCatalog(
  text: string,
  segment: SegmentCode,
  catalog: CatalogItem[],
  defaultProductCode: string,
): { codigo: string; texto: string } {
  const norm = normalizeStr(text);
  let produtoTexto = '';

  if (segment === 'INDUSTRIA_DISTRIBUIDORA') {
    const boxMatch = text.match(
      /(caixas?(?:\s+de\s+papel[aã]o)?(?:\s+(?:usadas?|novas?|maleta|sob\s+medida|onduladas?|kraft|grandes?|pequenas?|m[eé]dias?))*|chapas?(?:\s+de\s+papel[aã]o)?|embalagens?|envelopes?|bobinas?)/i,
    );
    if (boxMatch?.[1]) {
      produtoTexto = boxMatch[1].trim();
    }
  }

  // Tenta bater direto nos rótulos do catálogo da empresa
  for (const item of catalog) {
    const labelNorm = normalizeStr(item.label);
    if (labelNorm.length >= 3 && norm.includes(labelNorm)) {
      return { codigo: item.code, texto: produtoTexto || item.label };
    }
  }

  if (segment === 'INDUSTRIA_DISTRIBUIDORA') {
    const has = (code: string) => catalog.some((c) => c.code === code);
    if (/(usad|seminov|reaproveit|revend|atacad)/.test(norm) && has('REVENDA_ATACADO')) {
      return { codigo: 'REVENDA_ATACADO', texto: produtoTexto || 'Caixas usadas' };
    }
    if (/(sob medida|personaliz|impress|logotipo|\d+\s*x\s*\d+)/.test(norm) && has('SOB_MEDIDA')) {
      return { codigo: 'SOB_MEDIDA', texto: produtoTexto || 'Sob medida' };
    }
    if (/(fabric|caixa|papelao|embalag|maleta)/.test(norm) && has('FABRICACAO_PROPRIA')) {
      return { codigo: 'FABRICACAO_PROPRIA', texto: produtoTexto || 'Caixas de papelão' };
    }
    return { codigo: defaultProductCode, texto: produtoTexto };
  }

  // Segmento SEGUROS
  const seguroMap: [RegExp, string][] = [
    [/\b(auto|carro|veiculo|onix|hb20|corolla|gol|civic|fipe)\b/, 'AUTO'],
    [/\b(moto|motocicleta)\b/, 'MOTO'],
    [/\b(caminhao|frota|carreta)\b/, 'CAMINHAO'],
    [/\b(residencial|casa|apartamento|imovel)\b/, 'RESIDENCIAL'],
    [/\b(condominio)\b/, 'CONDOMINIO'],
    [/\b(empresarial|empresa|comercio|loja)\b/, 'EMPRESARIAL'],
    [/\b(vida em grupo|funcionarios)\b/, 'VIDA_GRUPO'],
    [/\b(vida)\b/, 'VIDA'],
    [/\b(saude|plano de saude|convenio)\b/, 'SAUDE'],
    [/\b(odonto|odontologico|dentista)\b/, 'ODONTO'],
    [/\b(viagem)\b/, 'VIAGEM'],
    [/\b(consorcio)\b/, 'CONSORCIO_AUTO'],
    [/\b(celular|iphone|samsung)\b/, 'CELULAR'],
    [/\b(pet|cachorro|gato)\b/, 'PET'],
    [/\b(bike|bicicleta)\b/, 'BIKE'],
  ];
  for (const [re, code] of seguroMap) {
    if (re.test(norm)) {
      const found = catalog.find((c) => c.code === code);
      if (found) return { codigo: found.code, texto: found.label };
    }
  }

  return { codigo: defaultProductCode, texto: produtoTexto };
}

export function extractWhatsAppFallback(params: {
  rawText: string;
  hintName?: string;
  hintPhone?: string;
  segment: SegmentCode;
  catalog: CatalogItem[];
  defaultProductCode: string;
}): ParsedWhatsAppDraft {
  const { rawText, hintName, hintPhone, segment, catalog, defaultProductCode } = params;
  const matched = matchProductFromCatalog(rawText, segment, catalog, defaultProductCode);
  return {
    nome: extractName(rawText, hintName),
    telefone: extractPhone(rawText, hintPhone),
    produtoTexto: matched.texto,
    produtoCodigo: matched.codigo,
    quantidade: extractQuantity(rawText),
    valorCitado: extractExplicitMoney(rawText),
    prazoCitado: extractDeadline(rawText),
  };
}

export async function parseWhatsAppMessage(params: {
  rawText: string;
  hintName?: string;
  hintPhone?: string;
  segment: SegmentCode;
  catalog: CatalogItem[];
  defaultProductCode: string;
}): Promise<ParseWhatsAppResult> {
  const fallback = extractWhatsAppFallback(params);

  if (!llmConfigured()) {
    return {
      draft: fallback,
      usedAI: false,
      fallbackNotice:
        'Preenchimento automático local aplicado — confira e ajuste qualquer campo antes de confirmar.',
    };
  }

  const catalogList = params.catalog
    .map((c) => `- ${c.code}: ${c.label}${c.description ? ` (${c.description})` : ''}`)
    .join('\n');

  const segmentContext =
    params.segment === 'INDUSTRIA_DISTRIBUIDORA'
      ? 'uma empresa comercial B2B / indústria e distribuidora'
      : 'uma corretora de seguros';

  const systemPrompt = `Você extrai dados estruturados de mensagens de WhatsApp para ${segmentContext}.
Responda EXCLUSIVAMENTE com um JSON válido, sem markdown nem comentários, neste formato exato:
{
  "nome": string,
  "telefone": string,
  "produtoTexto": string,
  "produtoCodigo": string,
  "quantidade": number | null,
  "valorCitado": number | null,
  "prazoCitado": string
}

Regras obrigatórias:
- Se não encontrar um campo na mensagem, retorne "" (string vazia) para texto ou null para números.
- NUNCA invente preço, valor, nome ou prazo que não esteja explícito na mensagem.
- "valorCitado" só deve ser preenchido se o cliente citou explicitamente um preço/orçamento em dinheiro. Caso contrário, null.
- "quantidade" deve ser um número inteiro positivo (ex.: "mil caixas usadas" -> 1000) ou null se não houver quantidade.
- "produtoTexto" deve guardar a descrição exata que o cliente pediu (ex.: "caixas usadas").
- "produtoCodigo" deve ser o código mais adequado da lista abaixo (ou "" se nenhum se aplicar):
${catalogList}`;

  const userPrompt = [
    params.hintName ? `Nome informado opcionalmente pelo operador: ${params.hintName}` : '',
    params.hintPhone ? `Telefone informado opcionalmente pelo operador: ${params.hintPhone}` : '',
    `Mensagem / conversa colada:\n"""\n${params.rawText.trim()}\n"""`,
  ]
    .filter(Boolean)
    .join('\n\n');

  try {
    const res = await chat(systemPrompt, userPrompt);
    if (!res?.text) {
      return {
        draft: fallback,
        usedAI: false,
        fallbackNotice:
          'IA indisponível no momento — usamos extração local e preservamos o texto original para você conferir.',
      };
    }

    const jsonMatch = res.text.match(/\{[\s\S]*\}/);
    if (!jsonMatch) {
      return {
        draft: fallback,
        usedAI: false,
        fallbackNotice:
          'Não foi possível estruturar automaticamente pela IA — confira ou complete os campos manualmente.',
      };
    }

    const parsed = JSON.parse(jsonMatch[0]) as Record<string, unknown>;
    const validCodes = new Set(params.catalog.map((c) => c.code));
    const aiCode = typeof parsed.produtoCodigo === 'string' && validCodes.has(parsed.produtoCodigo)
      ? parsed.produtoCodigo
      : fallback.produtoCodigo;

    const rawQty = parsed.quantidade;
    const aiQty =
      typeof rawQty === 'number' && Number.isFinite(rawQty) && rawQty > 0
        ? Math.round(rawQty)
        : typeof rawQty === 'string'
          ? (() => {
              const n = parseBrazilianNumber(rawQty);
              return n ? Math.round(n) : null;
            })()
          : null;

    const rawVal = parsed.valorCitado;
    const aiVal =
      typeof rawVal === 'number' && Number.isFinite(rawVal) && rawVal > 0
        ? Math.round(rawVal * 100) / 100
        : typeof rawVal === 'string'
          ? parseBrazilianNumber(rawVal)
          : null;

    // Segurança extra: se o texto não tiver nenhum dígito monetário/número, nunca aceita preço inventado pela IA.
    const safeVal = aiVal !== null && /\d/.test(params.rawText) ? aiVal : null;

    const draft: ParsedWhatsAppDraft = {
      nome:
        (params.hintName || '').trim() ||
        (typeof parsed.nome === 'string' ? parsed.nome.trim() : '') ||
        fallback.nome,
      telefone:
        (params.hintPhone || '').trim() ||
        (typeof parsed.telefone === 'string' ? parsed.telefone.trim() : '') ||
        fallback.telefone,
      produtoTexto:
        (typeof parsed.produtoTexto === 'string' ? parsed.produtoTexto.trim() : '') ||
        fallback.produtoTexto,
      produtoCodigo: aiCode || params.defaultProductCode,
      quantidade: aiQty ?? fallback.quantidade,
      valorCitado: safeVal,
      prazoCitado:
        (typeof parsed.prazoCitado === 'string' ? parsed.prazoCitado.trim() : '') ||
        fallback.prazoCitado,
    };

    return { draft, usedAI: true, fallbackNotice: null };
  } catch (err) {
    console.error('[whatsapp-parser]', err);
    return {
      draft: fallback,
      usedAI: false,
      fallbackNotice:
        'IA indisponível no momento — usamos extração local e preservamos o texto original para conferência manual.',
    };
  }
}
