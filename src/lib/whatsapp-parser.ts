/**
 * Parser estruturado de mensagens do WhatsApp (Degrau 1).
 * ─────────────────────────────────────────────────────────────────────────────
 * Extrai nome, telefone, produto/ramo, quantidade, valor citado e prazo citado
 * usando a camada de LLM existente como extrator principal, com fallback local
 * determinístico rigoroso caso a IA esteja indisponível. Nunca inventa preço.
 */

import { chatWithDiagnostics, llmConfigured, type LlmFailCode } from '@/lib/llm';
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
  const cleaned = raw.trim().replace(/\s+/g, '').replace(/[.,]+$/, '');
  if (!cleaned) return null;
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

/** Remove datas, horários, telefones, CEP/endereços, documentos, prazos e valores antes de ler quantidades. */
function scrubNonQuantityTokens(text: string): string {
  return normalizeStr(text)
    // Cabeçalhos de exportação do WhatsApp: "[14/12/2026, 09:30] Nome:" ou "14/12 09:30 - Nome:"
    .replace(/\[\s*\d{1,2}[\/\-.]\d{1,2}(?:[\/\-.]\d{2,4})?(?:[,\s]+\d{1,2}:\d{2}(?::\d{2})?)?\s*\]/g, ' ')
    .replace(/(?:^|\n)\s*\d{1,2}[\/\-.]\d{1,2}(?:[\/\-.]\d{2,4})?(?:[,\s]+\d{1,2}:\d{2})?\s*-\s*/g, ' ')
    // Datas com barra/hífen/ponto ou por extenso ("14 de dezembro")
    .replace(/\b\d{1,2}[\/\-.]\d{1,2}(?:[\/\-.]\d{2,4})?\b/g, ' ')
    .replace(/\b\d{1,2}\s+de\s+(?:jan(?:eiro)?|fev(?:ereiro)?|mar(?:co)?|abr(?:il)?|mai(?:o)?|jun(?:ho)?|jul(?:ho)?|ago(?:sto)?|set(?:embro)?|out(?:ubro)?|nov(?:embro)?|dez(?:embro)?)(?:\s+de\s+\d{2,4})?\b/g, ' ')
    .replace(/\bdia\s+\d{1,2}\b/g, ' ')
    // Horários ("14h", "14:30", "às 9h")
    .replace(/\b(?:as\s*)?\d{1,2}\s*[:h]\s*\d{0,2}\b/g, ' ')
    // Telefones, CEP, CPF, CNPJ
    .replace(/(?:\+?55\s*)?(?:\(?\d{2}\)?[\s.-]*)?(?:9\d{4}|\d{4})[-.\s]?\d{4}/g, ' ')
    .replace(/\bcep\s*[:\-]?\s*\d{5}-?\d{3}\b/g, ' ')
    .replace(/\b\d{5}-\d{3}\b/g, ' ')
    .replace(/\b\d{2,3}\.?\d{3}\.?\d{3}[\/\-]?\d{2,4}-?\d{2}\b/g, ' ')
    // Endereços ("Rua X, nº 14", "Av Brasil 1500", "numero 14")
    .replace(/\b(?:rua|r\.|av\.?|avenida|travessa|alameda|estrada|rodovia|lote|quadra|bloco|apto|apt|sala|loja|casa|n[oº°]?|numero)\s+[a-z0-9\s]{0,30}?\d+[a-z]?\b/g, ' ')
    // Valores monetários
    .replace(/r\$\s*\d[\d.,]*(?:\s*mil)?/g, ' ')
    .replace(/\d[\d.,]*(?:\s*mil)?\s*reais\b/g, ' ')
    // Dimensões (ex.: "40x30x25 cm")
    .replace(/\b\d+\s*x\s*\d+(?:\s*x\s*\d+)?(?:\s*(?:cm|mm|m))?\b/g, ' ')
    // Prazos em dias/semanas/meses/anos/horas
    .replace(/\b\d+\s*(?:dias?|semanas?|meses|mes|anos?|horas?)\b/g, ' ')
    // Anos civis (ex.: 2020..2035 — ano de modelo de veículo em SEGUROS nunca é quantidade)
    .replace(/\b(?:19\d{2}|20[0-3]\d)\b/g, ' ');
}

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

  const waExport = text.match(/(?:\]\s*|^\d{1,2}[\/\-.]\d{1,2}(?:[\/\-.]\d{2,4})?[^-\n]*-\s*)([^\n:]{1,60}):/m);
  if (waExport?.[1]) {
    const candidate = waExport[1]
      .replace(PHONE_RE, '')
      .replace(/\(\s*\)/g, '')
      .trim();
    if (candidate.length >= 2 && !/^\d+$/.test(candidate)) return candidate;
  }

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
  const norm = normalizeStr(text);

  // 1) "R$ 1.400,50", "R$1400", "R$ 2,5 mil"
  const rMatch = norm.match(/r\$\s*(\d[\d.,]*)(?:\s*(mil))?/i);
  if (rMatch?.[1]) {
    const val = parseBrazilianNumber(rMatch[1]);
    if (val !== null) {
      const mult = rMatch[2] ? 1000 : 1;
      return Math.round(val * mult * 100) / 100;
    }
  }

  // 2) "1.400 reais", "2 mil reais"
  const reaisMatch = norm.match(/(\d[\d.,]*)(?:\s*(mil))?\s*reais\b/i);
  if (reaisMatch?.[1]) {
    const val = parseBrazilianNumber(reaisMatch[1]);
    if (val !== null) {
      const mult = reaisMatch[2] ? 1000 : 1;
      return Math.round(val * mult * 100) / 100;
    }
  }

  // 3) Palavra de preço explícita ("valor de 1400", "preço 1.400", "orçamento 2000", "fechado em 1500")
  // Exige NÃO estar seguido por unidade física/tempo.
  const priceWordMatch = norm.match(
    /\b(?:valor|preco|orcamento|premio|total|fechado em)\s*(?:de|em|por)?\s*[:=]?\s*(?:r\$\s*)?(\d[\d.,]*)(?:\s*(mil))?\b(?!\s*(?:caixas?|cx|un|und|unid|unidades?|pecas?|chapas?|embalagens?|dias?|semanas?|meses|anos?|veiculos?|vidas?))/i,
  );
  if (priceWordMatch?.[1]) {
    const val = parseBrazilianNumber(priceWordMatch[1]);
    if (val !== null) {
      const mult = priceWordMatch[2] ? 1000 : 1;
      return Math.round(val * mult * 100) / 100;
    }
  }

  return null;
}

const WORD_QUANTITIES: Record<string, number> = {
  cinquenta: 50,
  cem: 100,
  cento: 100,
  duzentos: 200,
  duzentas: 200,
  trezentos: 300,
  trezentas: 300,
  quatrocentos: 400,
  quatrocentas: 400,
  quinhentos: 500,
  quinhentas: 500,
  seiscentos: 600,
  seiscentas: 600,
  setecentos: 700,
  setecentas: 700,
  oitocentos: 800,
  oitocentas: 800,
  novecentos: 900,
  novecentas: 900,
  mil: 1000,
  'um mil': 1000,
  'dois mil': 2000,
  'duas mil': 2000,
  'tres mil': 3000,
  'quatro mil': 4000,
  'cinco mil': 5000,
  'dez mil': 10000,
};

function parseQtyToken(token: string): number | null {
  const t = normalizeStr(token).trim();
  if (WORD_QUANTITIES[t]) return WORD_QUANTITIES[t];

  const numMil = t.match(/^(\d+(?:[.,]\d+)?)\s*mil(?:heiros?)?$/);
  if (numMil?.[1]) {
    const base = parseBrazilianNumber(numMil[1]);
    return base ? Math.round(base * 1000) : null;
  }

  const n = parseBrazilianNumber(t);
  return n && n <= 1_000_000 ? Math.round(n) : null;
}

interface ItemMention {
  qty: number;
  phrase: string;
}

/**
 * Extrai apenas quantidades explicitamente ligadas a produto ou unidade (nunca número solto ou data).
 * Também identifica pedidos mistos com 2+ itens (ex.: "300 usadas mais 200 novas").
 */
function extractProductItems(
  text: string,
  segment: SegmentCode,
): { quantidade: number | null; items: ItemMention[] } {
  const scrubbed = scrubNonQuantityTokens(text);

  const unitAlternation =
    segment === 'SEGUROS'
      ? 'veiculos?|carros?|motos?|caminhoes|caminhao|vidas?|funcionarios?|pessoas?|colaboradores?|imoveis|imovel|apartamentos?|aparelhos?|celulares?|equipamentos?|unidades?|itens|unid|und|un'
      : 'caixas?(?:\\s+de\\s+papelao)?|cxs?|cx|unidades?|unid|und|un|pecas?|chapas?|embalagens?|embalagem|envelopes?|bobinas?|pacotes?|fardos?|pallets?|paletes?|itens|rolos?|sacos?|kits?|lotes?|usadas?|novas?|seminovas?|personalizadas?|onduladas?|maletas?';

  const qtyExpr =
    '(?:\\d+(?:[.,]\\d+)?\\s*mil(?:heiros?)?|\\d{1,3}(?:\\.\\d{3})+|\\d{1,6}|(?:um|dois|duas|tres|quatro|cinco|dez)\\s+mil|mil|cinquenta|cem|cento|duzent[oa]s|trezent[oa]s|quatrocent[oa]s|quinhent[oa]s|seiscent[oa]s|setecent[oa]s|oitocent[oa]s|novecent[oa]s)';

  // Casa "<qtd> [de] <unidade/produto> [qualificador opcional]"
  const itemRe = new RegExp(
    `\\b(${qtyExpr})\\s+(?:de\\s+)?(${unitAlternation})(?:\\s+(?:de\\s+)?(papelao|usadas?|novas?|seminovas?|maleta|onduladas?|kraft|sob\\s+medida|personalizadas?|grandes?|pequenas?|medias?|diversas?))*`,
    'gi',
  );

  const items: ItemMention[] = [];
  for (const m of scrubbed.matchAll(itemRe)) {
    const qty = parseQtyToken(m[1]);
    if (!qty) continue;
    // Constrói descrição do trecho encontrado sem pegar o número duplicado caso só haja 1 item
    const fullPhrase = m[0].replace(m[1], '').replace(/^\s*de\s+/, '').trim();
    items.push({ qty, phrase: fullPhrase || m[2] });
  }

  // Fallback para rótulo explícito tipo "qtd: 500" / "quantidade 500"
  if (items.length === 0) {
    const explicitLabel = scrubbed.match(new RegExp(`\\b(?:qtd|qtde|quantidade)\\s*[:=\\-]?\\s*(${qtyExpr})\\b`, 'i'));
    if (explicitLabel?.[1]) {
      const q = parseQtyToken(explicitLabel[1]);
      if (q) return { quantidade: q, items: [] };
    }
    return { quantidade: null, items: [] };
  }

  const totalQty = items.reduce((acc, it) => acc + it.qty, 0);
  return { quantidade: totalQty, items };
}

function extractDeadline(text: string): string {
  // Remove marcadores/timestamps de conversa do WhatsApp para não virarem prazo citado
  const cleaned = text
    .replace(/\[\s*\d{1,2}[\/\-.]\d{1,2}(?:[\/\-.]\d{2,4})?(?:[,\s]+\d{1,2}:\d{2}(?::\d{2})?)?\s*\]/g, ' ')
    .replace(/(?:^|\n)\s*\d{1,2}[\/\-.]\d{1,2}(?:[\/\-.]\d{2,4})?(?:[,\s]+\d{1,2}:\d{2})?\s*-\s*/g, ' ');

  // Prioriza prazos precedidos por preposição de entrega ("para sexta-feira", "até dia 20/12", "entrega em 10 dias")
  const withPrep = cleaned.match(
    /(?:para(?:\s+entrega)?(?:\s+em)?|pra|at[eé]|entrega(?:\s+(?:para|em|at[eé]))?|preciso\s+(?:para|at[eé]|em)|em)\s+((?:hoje|amanh[ãa]|(?:na\s+)?(?:segunda|ter[çc]a|quarta|quinta|sexta|s[áa]bado|domingo)(?:-feira)?|semana que vem|pr[óo]xima semana|este m[êe]s|esse m[êe]s|dia\s+\d{1,2}(?:\/\d{1,2})?|\d{1,2}\/\d{1,2}(?:\/\d{2,4})?|\d+\s*(?:dias?|semanas?|horas?)))/i,
  );
  if (withPrep?.[1]) return withPrep[1].trim();

  // Sem preposição: aceita termos inequívocos de prazo (não captura "Dia 14 passei aí")
  const direct = cleaned.match(
    /\b(hoje|amanh[ãa]|(?:segunda|ter[çc]a|quarta|quinta|sexta|s[áa]bado|domingo)-feira|semana que vem|pr[óo]xima semana)\b/i,
  );
  if (direct?.[1]) return direct[1].trim();

  if (/\burgente\b|\bcom urg[êe]ncia\b/i.test(cleaned)) return 'Urgente';
  return '';
}

function pickOutrosCode(catalog: CatalogItem[], fallbackCode: string): string {
  const found = catalog.find(
    (c) => c.code === 'OUTROS_ITENS' || c.code === 'OUTROS' || normalizeStr(c.label).includes('outro'),
  );
  return found?.code || fallbackCode;
}

function cleanUnclearExcerpt(text: string): string {
  // Remove cumprimentos/telefones/timestamps curtos mantendo a essência do pedido original
  return text
    .replace(/\[\s*\d{1,2}[\/\-.]\d{1,2}(?:[\/\-.]\d{2,4})?(?:[,\s]+\d{1,2}:\d{2}(?::\d{2})?)?\s*\]/g, ' ')
    .replace(/(?:\+?55\s*)?(?:\(?\d{2}\)?[\s.-]*)?(?:9\d{4}|\d{4})[-.\s]?\d{4}/g, ' ')
    .replace(/\b(oi|ol[áa]|bom dia|boa tarde|boa noite|tudo bem\??)\b[,!\s]*/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120);
}

function matchProductFromCatalog(
  text: string,
  segment: SegmentCode,
  catalog: CatalogItem[],
  outrosCode: string,
  items: ItemMention[],
): { codigo: string; texto: string } {
  const norm = normalizeStr(text);
  const has = (code: string) => catalog.some((c) => c.code === code);

  if (segment === 'INDUSTRIA_DISTRIBUIDORA') {
    // Pedido misto (2+ itens distintos, ex.: "300 usadas mais 200 novas")
    if (items.length >= 2) {
      const combined = items.map((it) => `${it.qty} ${it.phrase}`).join(' + ');
      const hasUsada = items.some((it) => /(usad|seminov|reaproveit|revend)/.test(it.phrase));
      const hasNova = items.some((it) => /(nov|fabric|maleta)/.test(it.phrase));
      const hasSobMedida = items.some((it) => /(sob medida|personaliz)/.test(it.phrase));
      const codigo =
        hasUsada && !hasNova && !hasSobMedida && has('REVENDA_ATACADO')
          ? 'REVENDA_ATACADO'
          : !hasUsada && !hasNova && hasSobMedida && has('SOB_MEDIDA')
            ? 'SOB_MEDIDA'
            : (!hasUsada && hasNova && !hasSobMedida && has('FABRICACAO_PROPRIA'))
              ? 'FABRICACAO_PROPRIA'
              : outrosCode;
      return { codigo, texto: combined };
    }

    const boxMatch = text.match(
      /(caixas?(?:\s+de\s+papel[aã]o)?(?:\s+(?:usadas?|novas?|maleta|sob\s+medida|onduladas?|kraft|grandes?|pequenas?|m[eé]dias?))*|chapas?(?:\s+de\s+papel[aã]o)?(?:\s+(?:usadas?|novas?|onduladas?))?|embalagens?(?:\s+(?:especiais?|personalizadas?))?|envelopes?|bobinas?)/i,
    );
    const produtoTexto = boxMatch?.[1]?.trim() || (items[0]?.phrase || '');

    // Classificação clara só quando há evidência explícita; caso contrário cai em Outros com descrição original.
    if (/(usad|seminov|reaproveit|revend|atacad)/.test(norm) && has('REVENDA_ATACADO')) {
      return { codigo: 'REVENDA_ATACADO', texto: produtoTexto || 'Caixas usadas' };
    }
    if (/(sob medida|personaliz|impress|\d+\s*x\s*\d+)/.test(norm) && has('SOB_MEDIDA')) {
      return { codigo: 'SOB_MEDIDA', texto: produtoTexto || 'Sob medida' };
    }
    if (/(fabricacao propria|fabricacao|nova|novas|maleta|sob encomenda)/.test(norm) && has('FABRICACAO_PROPRIA')) {
      return { codigo: 'FABRICACAO_PROPRIA', texto: produtoTexto || 'Caixas novas' };
    }

    // Sem clareza de categoria ("caixas" genérico, "materiais", "itens", etc.): cai em Outros com texto original.
    return {
      codigo: outrosCode,
      texto: produtoTexto || cleanUnclearExcerpt(text),
    };
  }

  if (segment === 'IMOBILIARIA') {
    const isRent = /\b(aluguel|alugar|locacao|locar|inquilino)\b/.test(norm);
    const code = isRent && has('LOCACAO_IMOVEL') ? 'LOCACAO_IMOVEL' : has('VENDA_IMOVEL') ? 'VENDA_IMOVEL' : outrosCode;
    return {
      codigo: code,
      texto: cleanUnclearExcerpt(text) || (isRent ? 'Interesse em locação' : 'Interesse em compra'),
    };
  }

  // Segmento SEGUROS
  const seguroMap: [RegExp, string][] = [
    [/\b(auto|carro|veiculo|onix|hb20|corolla|gol|civic|fipe)\b/, 'AUTO'],
    [/\b(moto|motocicleta)\b/, 'MOTO'],
    [/\b(caminhao|frota|carreta)\b/, 'CAMINHAO'],
    [/\b(residencial|casa|apartamento|apto|imovel)\b/, 'RESIDENCIAL'],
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

  for (const item of catalog) {
    const labelNorm = normalizeStr(item.label);
    if (labelNorm.length >= 3 && norm.includes(labelNorm)) {
      return { codigo: item.code, texto: item.label };
    }
  }

  return { codigo: outrosCode, texto: cleanUnclearExcerpt(text) };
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
  const outrosCode = pickOutrosCode(catalog, defaultProductCode);
  const { quantidade, items } = extractProductItems(rawText, segment);
  const matched = matchProductFromCatalog(rawText, segment, catalog, outrosCode, items);

  return {
    nome: extractName(rawText, hintName),
    telefone: extractPhone(rawText, hintPhone),
    produtoTexto: matched.texto,
    produtoCodigo: matched.codigo,
    quantidade,
    valorCitado: extractExplicitMoney(rawText),
    prazoCitado: extractDeadline(rawText),
  };
}

function buildFallbackNotice(code: LlmFailCode | 'json_invalido' | null): string {
  switch (code) {
    case 'sem_chave':
      return 'IA não configurada neste ambiente — leitura local aplicada com o texto original preservado.';
    case 'timeout':
      return 'IA indisponível agora (tempo limite no provedor) — leitura local aplicada com o texto original preservado.';
    case 'autenticacao':
      return 'IA indisponível agora (credencial recusada no provedor) — leitura local aplicada para você conferir.';
    case 'cota_ou_limite':
      return 'IA indisponível agora (limite de uso/cota no provedor) — leitura local aplicada para você conferir.';
    case 'modelo_invalido':
      return 'IA indisponível agora (modelo indisponível no provedor) — leitura local aplicada para você conferir.';
    case 'json_invalido':
      return 'Resposta da IA incompleta — leitura local aplicada com o texto original preservado.';
    default:
      return 'IA indisponível agora — leitura local aplicada com o texto original preservado.';
  }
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
  const outrosCode = pickOutrosCode(params.catalog, params.defaultProductCode);

  if (!llmConfigured()) {
    return {
      draft: fallback,
      usedAI: false,
      fallbackNotice: buildFallbackNotice('sem_chave'),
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
- NUNCA invente preço, valor, nome, quantidade ou prazo que não esteja explícito na mensagem.
- "quantidade": SOMENTE quando ligada a produto ou unidade (ex.: "500 caixas", "mil caixas", "100 unidades"). NUNCA use datas (ex.: 14/12), horários, números de endereço/CEP, telefones ou ano de veículo (ex.: Onix 2023) como quantidade.
- Pedido misto (ex.: "300 caixas usadas mais 200 novas"): preserve OS DOIS itens em "produtoTexto" (ex.: "300 caixas usadas + 200 novas") e some as quantidades em "quantidade" (500).
- "valorCitado": preencha SOMENTE se houver preço/orçamento explícito em dinheiro (com R$, reais ou valor citado), mesmo com prazo na mesma frase. Caso contrário, null.
- Produto sem clareza de categoria: use "${outrosCode}" (Outros) em "produtoCodigo" com a descrição original em "produtoTexto", nunca classifique como Fabricação Própria por padrão.
- "produtoCodigo" deve ser exatamente um dos códigos desta lista:
${catalogList}`;

  const userPrompt = [
    params.hintName ? `Nome informado opcionalmente pelo operador: ${params.hintName}` : '',
    params.hintPhone ? `Telefone informado opcionalmente pelo operador: ${params.hintPhone}` : '',
    `Mensagem / conversa colada:\n"""\n${params.rawText.trim()}\n"""`,
  ]
    .filter(Boolean)
    .join('\n\n');

  try {
    const { result, failCode } = await chatWithDiagnostics(systemPrompt, userPrompt, {
      timeoutMs: 6500,
      totalBudgetMs: 11500,
    });

    if (!result?.text) {
      return {
        draft: fallback,
        usedAI: false,
        fallbackNotice: buildFallbackNotice(failCode),
      };
    }

    const jsonMatch = result.text.match(/\{[\s\S]*\}/);
    if (!jsonMatch) {
      return {
        draft: fallback,
        usedAI: false,
        fallbackNotice: buildFallbackNotice('json_invalido'),
      };
    }

    const parsed = JSON.parse(jsonMatch[0]) as Record<string, unknown>;
    const validCodes = new Set(params.catalog.map((c) => c.code));
    const aiCode =
      typeof parsed.produtoCodigo === 'string' && validCodes.has(parsed.produtoCodigo)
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

    // Guarda contra alucinação de preço quando não há menção numérica nem monetária na mensagem.
    const hasPriceHint = /\d|reais|real|r\$/i.test(params.rawText);
    const safeVal = aiVal !== null && hasPriceHint ? aiVal : fallback.valorCitado;

    // Guarda em SEGUROS: ano de veículo (ex.: Onix 2023) nunca deve virar quantidade.
    const isVehicleYearInSeguros =
      params.segment === 'SEGUROS' &&
      fallback.quantidade === null &&
      aiQty !== null &&
      aiQty >= 1980 &&
      aiQty <= 2035;
    const safeQty = isVehicleYearInSeguros ? null : (aiQty ?? fallback.quantidade);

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
      produtoCodigo: aiCode || outrosCode,
      quantidade: safeQty,
      valorCitado: safeVal,
      prazoCitado:
        (typeof parsed.prazoCitado === 'string' ? parsed.prazoCitado.trim() : '') ||
        fallback.prazoCitado,
    };

    return { draft, usedAI: true, fallbackNotice: null };
  } catch (err) {
    console.warn('[whatsapp-parser] erro ao processar JSON da IA', err instanceof Error ? err.message : '');
    return {
      draft: fallback,
      usedAI: false,
      fallbackNotice: buildFallbackNotice('json_invalido'),
    };
  }
}
