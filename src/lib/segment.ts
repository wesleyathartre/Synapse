/**
 * Dicionário central de segmentos (verticais) do Synapse CRM.
 * ─────────────────────────────────────────────────────────────────────────────
 * Mantém o padrão SEGUROS 100% intacto para corretoras e permite operar o
 * segmento INDUSTRIA_DISTRIBUIDORA (comercial B2B + financeiro, sem ERP fabril).
 */

export const SEGMENTS = ['SEGUROS', 'INDUSTRIA_DISTRIBUIDORA', 'IMOBILIARIA'] as const;
export type SegmentCode = (typeof SEGMENTS)[number];

export function isSegmentCode(v: unknown): v is SegmentCode {
  return typeof v === 'string' && (SEGMENTS as readonly string[]).includes(v);
}

export function normalizeSegment(v?: string | null): SegmentCode {
  return isSegmentCode(v) ? v : 'SEGUROS';
}

export const SEGMENT_OPTIONS: { code: SegmentCode; label: string; shortLabel: string; description: string }[] = [
  {
    code: 'SEGUROS',
    label: 'Corretora de Seguros',
    shortLabel: 'Seguros',
    description: 'Leads, funil, apólices, renovações, sinistros, seguradoras e boletos.',
  },
  {
    code: 'INDUSTRIA_DISTRIBUIDORA',
    label: 'Indústria & Distribuidora',
    shortLabel: 'Indústria / Dist.',
    description: 'Leads, funil, pedidos, fornecedores, boletos e financeiro comercial B2B.',
  },
  {
    code: 'IMOBILIARIA',
    label: 'Imobiliária',
    shortLabel: 'Imobiliária',
    description: 'Interessados, imóveis, visitas agendadas, propostas, fechamentos e comissão.',
  },
];

export interface SegmentLabels {
  code: SegmentCode;
  orgSingular: string;
  orgPlural: string;
  sellerSingular: string;
  sellerHeaderSubtitle: string;
  itemSingular: string;
  itemPlural: string;
  supplierSingular: string;
  supplierPlural: string;
  dealValueLabel: string;
  dealValueField: string;
  secondaryValueLabel: string;
  renewalSingular: string;
  renewalPlural: string;
  winActionTitle: string;
  hasClaims: boolean;
  whatsappCtaLabel: string;
  whatsappModalTitle: string;
  whatsappProductLabel: string;
  whatsappQtyLabel: string;
  whatsappValueLabel: string;
}

export const SEGMENT_LABELS: Record<SegmentCode, SegmentLabels> = {
  SEGUROS: {
    code: 'SEGUROS',
    orgSingular: 'Corretora',
    orgPlural: 'Corretoras',
    sellerSingular: 'Corretor',
    sellerHeaderSubtitle: 'Corretor de Seguros',
    itemSingular: 'Apólice',
    itemPlural: 'Apólices',
    supplierSingular: 'Seguradora',
    supplierPlural: 'Seguradoras',
    dealValueLabel: 'Prêmio',
    dealValueField: 'Prêmio (R$)',
    secondaryValueLabel: 'Comissão',
    renewalSingular: 'Renovação',
    renewalPlural: 'Renovações',
    winActionTitle: 'Fechar venda e gerar apólice',
    hasClaims: true,
    whatsappCtaLabel: 'Nova cotação do WhatsApp',
    whatsappModalTitle: 'Nova cotação a partir do WhatsApp',
    whatsappProductLabel: 'Ramo / Produto',
    whatsappQtyLabel: 'Quantidade / Itens (opcional)',
    whatsappValueLabel: 'Prêmio citado (R$)',
  },
  INDUSTRIA_DISTRIBUIDORA: {
    code: 'INDUSTRIA_DISTRIBUIDORA',
    orgSingular: 'Empresa',
    orgPlural: 'Empresas',
    sellerSingular: 'Vendedor',
    sellerHeaderSubtitle: 'Comercial B2B',
    itemSingular: 'Pedido',
    itemPlural: 'Pedidos',
    supplierSingular: 'Fornecedor',
    supplierPlural: 'Fornecedores',
    dealValueLabel: 'Valor vendido',
    dealValueField: 'Valor do pedido (R$)',
    secondaryValueLabel: 'A receber',
    renewalSingular: 'Recompra prevista',
    renewalPlural: 'Recompras previstas',
    winActionTitle: 'Fechar venda e gerar pedido',
    hasClaims: false,
    whatsappCtaLabel: 'Novo pedido a partir do WhatsApp',
    whatsappModalTitle: 'Novo pedido a partir do WhatsApp',
    whatsappProductLabel: 'Produto',
    whatsappQtyLabel: 'Quantidade',
    whatsappValueLabel: 'Valor citado (R$)',
  },
  IMOBILIARIA: {
    code: 'IMOBILIARIA',
    orgSingular: 'Imobiliária',
    orgPlural: 'Imobiliárias',
    sellerSingular: 'Corretor',
    sellerHeaderSubtitle: 'Imobiliária',
    itemSingular: 'Fechamento',
    itemPlural: 'Fechamentos',
    supplierSingular: 'Proprietário',
    supplierPlural: 'Proprietários',
    dealValueLabel: 'Valor negociado',
    dealValueField: 'Valor do imóvel / locação (R$)',
    secondaryValueLabel: 'Comissão',
    renewalSingular: 'Retorno',
    renewalPlural: 'Retornos',
    winActionTitle: 'Fechar venda / locação e gerar comissão',
    hasClaims: false,
    whatsappCtaLabel: 'Novo interessado do WhatsApp',
    whatsappModalTitle: 'Novo interessado a partir do WhatsApp',
    whatsappProductLabel: 'Finalidade',
    whatsappQtyLabel: 'Quartos (opcional)',
    whatsappValueLabel: 'Orçamento citado (R$)',
  },
};

export function getSegmentLabels(segment?: string | null): SegmentLabels {
  return SEGMENT_LABELS[normalizeSegment(segment)];
}
