/**
 * Integração Synapse ⇄ TRE Logística (API + webhook).
 * - Synapse envia o pedido fechado ao TRE (POST /integracoes/synapse/pedidos).
 * - TRE devolve cada mudança de status por webhook assinado (HMAC-SHA256).
 * Segredos vêm só de variáveis de ambiente e nunca são logados ou exibidos.
 */
import crypto from 'crypto';
import { prisma } from '@/lib/prisma';

export const DELIVERY_STATUSES = [
  'AGUARDANDO_ROTA',
  'EM_ROTA',
  'SAIU_PARA_ENTREGA',
  'ENTREGUE',
  'ENTREGA_PARCIAL',
  'OCORRENCIA',
  'CANCELADA',
] as const;
export type DeliveryStatus = (typeof DELIVERY_STATUSES)[number];

export const DELIVERY_STATUS_LABEL: Record<string, string> = {
  AGUARDANDO_ROTA: 'Aguardando rota',
  EM_ROTA: 'Programada',
  SAIU_PARA_ENTREGA: 'Saiu para entrega',
  ENTREGUE: 'Entregue',
  ENTREGA_PARCIAL: 'Entrega parcial',
  OCORRENCIA: 'Ocorrência',
  CANCELADA: 'Entrega cancelada',
};

export function isDeliveryStatus(v: string): v is DeliveryStatus {
  return (DELIVERY_STATUSES as readonly string[]).includes(v);
}

// Tolerância para replay de webhook (5 minutos)
const WEBHOOK_TOLERANCE_MS = 5 * 60 * 1000;
const SEND_TIMEOUT_MS = 8000;

function parseOrgApiKeys(): Record<string, string> {
  const raw = process.env.TRE_INTEGRATION_KEYS;
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function resolveTreApiKey(orgId?: string): string {
  const map = parseOrgApiKeys();
  if (orgId && typeof map[orgId] === 'string' && map[orgId].trim()) {
    return map[orgId].trim();
  }
  return (process.env.TRE_API_KEY || '').trim();
}

export function treConfigured(orgId?: string): boolean {
  return !!(process.env.TRE_API_URL && resolveTreApiKey(orgId));
}

function treBase(): string {
  return (process.env.TRE_API_URL || '').replace(/\/$/, '');
}

export function signWebhook(secret: string, timestamp: string, rawBody: string): string {
  return 'sha256=' + crypto.createHmac('sha256', secret).update(`${timestamp}.${rawBody}`).digest('hex');
}

export function verifyWebhookSignature(
  secret: string | undefined,
  timestamp: string | null,
  signature: string | null,
  rawBody: string,
  now = Date.now(),
): { ok: boolean; reason?: string } {
  if (!secret) return { ok: false, reason: 'secret-not-configured' };
  if (!timestamp || !signature) return { ok: false, reason: 'missing-headers' };
  const ts = Number(timestamp);
  if (!Number.isFinite(ts) || Math.abs(now - ts) > WEBHOOK_TOLERANCE_MS) return { ok: false, reason: 'stale-timestamp' };
  const expected = signWebhook(secret, timestamp, rawBody);
  const a = Buffer.from(expected);
  const b = Buffer.from(signature);
  if (a.length !== b.length) return { ok: false, reason: 'bad-signature' };
  return crypto.timingSafeEqual(a, b) ? { ok: true } : { ok: false, reason: 'bad-signature' };
}

export async function logIntegration(entry: {
  orgId?: string | null;
  direction: 'OUT' | 'IN';
  endpoint: string;
  ref?: string | null;
  ok: boolean;
  statusCode?: number | null;
  message?: string | null;
}) {
  try {
    await prisma.integrationLog.create({
      data: {
        orgId: entry.orgId ?? null,
        direction: entry.direction,
        endpoint: entry.endpoint,
        ref: entry.ref ?? null,
        ok: entry.ok,
        statusCode: entry.statusCode ?? null,
        message: entry.message ? String(entry.message).slice(0, 300) : null,
      },
    });
  } catch {
    // log nunca pode derrubar o fluxo principal
  }
}

type PolicyForDelivery = {
  id: string;
  orgId: string;
  number: string;
  clientId: string;
  clientName: string;
  premium: number;
  createdAt: Date;
  notes: string | null;
  deliveryMode: string | null;
  deliveryAddress: string | null;
  deliveryCity: string | null;
  deliveryState: string | null;
  deliveryZip: string | null;
  deliveryWindow: string | null;
  deliveryDate: string | null;
  deliveryNotes: string | null;
  dealId: string | null;
};

/** Monta o corpo do contrato Synapse → TRE (somente o necessário para entregar). */
export async function buildTrePayload(p: PolicyForDelivery) {
  const [client, deal] = await Promise.all([
    prisma.client.findUnique({
      where: { id: p.clientId },
      select: { name: true, phone: true, cpfCnpj: true },
    }),
    p.dealId
      ? prisma.deal.findUnique({ where: { id: p.dealId }, select: { title: true, quantity: true, product: true } })
      : Promise.resolve(null),
  ]);

  const quantity = deal?.quantity && deal.quantity > 0 ? deal.quantity : 1;
  const produto = deal?.title || deal?.product || `Pedido ${p.number}`;

  return {
    origem: 'SYNAPSE',
    empresa_id: p.orgId,
    pedido_id: p.id,
    pedido_codigo: p.number,
    cliente: {
      nome: client?.name || p.clientName,
      telefone: client?.phone || '',
      documento: client?.cpfCnpj || '',
    },
    entrega: {
      endereco: p.deliveryAddress || '',
      cidade: p.deliveryCity || '',
      uf: (p.deliveryState || '').toUpperCase().slice(0, 2),
      cep: p.deliveryZip || '',
      janela: p.deliveryWindow || '',
      observacao: p.deliveryNotes || '',
      data: p.deliveryDate || undefined,
    },
    itens: [{ produto, quantidade: quantity, unidade: 'un' }],
    valor_total: p.premium || 0,
    criado_em: p.createdAt.toISOString(),
  };
}

async function treFetch(path: string, init: { method: string; body?: unknown; orgId?: string }) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), SEND_TIMEOUT_MS);
  try {
    const res = await fetch(`${treBase()}${path}`, {
      method: init.method,
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': resolveTreApiKey(init.orgId),
      },
      body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
      signal: ctrl.signal,
      cache: 'no-store',
    });
    const json = await res.json().catch(() => ({}));
    return { status: res.status, ok: res.ok, json: json as Record<string, any> };
  } finally {
    clearTimeout(timer);
  }
}

/** Envia (ou reenvia, de forma idempotente) o pedido ao TRE e atualiza o estado de sincronização. */
export async function sendDeliveryToTre(policyId: string): Promise<{ ok: boolean; pending?: boolean; error?: string }> {
  const policy = await prisma.policy.findUnique({ where: { id: policyId } });
  if (!policy) return { ok: false, error: 'Pedido não encontrado' };
  if (policy.deliveryMode !== 'ENTREGA') return { ok: false, error: 'Pedido marcado como retirada no local.' };

  if (!treConfigured(policy.orgId)) {
    await prisma.policy.update({
      where: { id: policy.id },
      data: {
        deliverySyncStatus: 'PENDING_SYNC',
        deliverySyncError: 'Integração com o TRE ainda não configurada no servidor.',
      },
    });
    await logIntegration({ orgId: policy.orgId, direction: 'OUT', endpoint: 'POST /integracoes/synapse/pedidos', ref: policy.number, ok: false, message: 'TRE_API_URL/TRE_API_KEY ausentes' });
    return { ok: false, pending: true, error: 'Integração com o TRE não configurada. O pedido ficou aguardando sincronização.' };
  }

  const payload = await buildTrePayload(policy);
  const attempts = (policy.deliveryAttempts || 0) + 1;

  try {
    const res = await treFetch('/integracoes/synapse/pedidos', { method: 'POST', body: payload, orgId: policy.orgId });
    if (res.ok && (res.json.entregaId || res.json.entrega_id)) {
      const entregaId = String(res.json.entregaId || res.json.entrega_id);
      await prisma.policy.update({
        where: { id: policy.id },
        data: {
          treDeliveryId: entregaId,
          deliverySyncStatus: 'SYNCED',
          deliverySyncError: null,
          deliveryAttempts: attempts,
          deliveryLastAttempt: new Date(),
          // Só define o status inicial se ainda não houver status vindo do TRE (reenvio não regride)
          deliveryStatus: policy.deliveryStatus || 'AGUARDANDO_ROTA',
        },
      });
      await logIntegration({ orgId: policy.orgId, direction: 'OUT', endpoint: 'POST /integracoes/synapse/pedidos', ref: policy.number, ok: true, statusCode: res.status, message: res.json.duplicado ? 'Reenvio: entrega já existia (idempotente)' : 'Entrega criada no TRE' });
      return { ok: true };
    }

    const msg = String(res.json.message || `Resposta ${res.status} do TRE`).slice(0, 250);
    // 4xx (exceto 408/429) = dado inválido: marca ERROR (não adianta repetir). Demais: tenta de novo.
    const permanent = res.status >= 400 && res.status < 500 && res.status !== 408 && res.status !== 429;
    await prisma.policy.update({
      where: { id: policy.id },
      data: {
        deliverySyncStatus: permanent ? 'ERROR' : 'PENDING_SYNC',
        deliverySyncError: msg,
        deliveryAttempts: attempts,
        deliveryLastAttempt: new Date(),
      },
    });
    await logIntegration({ orgId: policy.orgId, direction: 'OUT', endpoint: 'POST /integracoes/synapse/pedidos', ref: policy.number, ok: false, statusCode: res.status, message: msg });
    return { ok: false, pending: !permanent, error: msg };
  } catch (err: any) {
    const msg = err?.name === 'AbortError' ? 'TRE não respondeu a tempo' : 'TRE indisponível';
    await prisma.policy.update({
      where: { id: policy.id },
      data: {
        deliverySyncStatus: 'PENDING_SYNC',
        deliverySyncError: msg,
        deliveryAttempts: attempts,
        deliveryLastAttempt: new Date(),
      },
    });
    await logIntegration({ orgId: policy.orgId, direction: 'OUT', endpoint: 'POST /integracoes/synapse/pedidos', ref: policy.number, ok: false, message: msg });
    return { ok: false, pending: true, error: `${msg}. Aguardando sincronização.` };
  }
}

/** Cancela a entrega no TRE. Se já saiu, o TRE vira ocorrência para decisão humana. */
export async function cancelDeliveryOnTre(policyId: string): Promise<{ ok: boolean; occurrence?: boolean; error?: string }> {
  const policy = await prisma.policy.findUnique({ where: { id: policyId } });
  if (!policy || !policy.treDeliveryId) return { ok: true };
  if (!treConfigured(policy.orgId)) return { ok: false, error: 'Integração com o TRE não configurada.' };

  try {
    const res = await treFetch(`/integracoes/synapse/pedidos/${encodeURIComponent(policy.id)}/cancelar`, {
      method: 'POST',
      body: { empresa_id: policy.orgId, motivo: 'Pedido cancelado no Synapse' },
      orgId: policy.orgId,
    });
    await logIntegration({ orgId: policy.orgId, direction: 'OUT', endpoint: 'POST /integracoes/synapse/pedidos/:id/cancelar', ref: policy.number, ok: res.ok, statusCode: res.status, message: res.ok ? (res.json.ocorrencia ? 'Já em rota: virou ocorrência' : 'Entrega cancelada') : String(res.json.message || '').slice(0, 200) });
    if (!res.ok) return { ok: false, error: String(res.json.message || `TRE respondeu ${res.status}`) };
    return { ok: true, occurrence: !!res.json.ocorrencia };
  } catch {
    await logIntegration({ orgId: policy.orgId, direction: 'OUT', endpoint: 'POST /integracoes/synapse/pedidos/:id/cancelar', ref: policy.number, ok: false, message: 'TRE indisponível' });
    return { ok: false, error: 'TRE indisponível. Cancele a entrega diretamente no TRE.' };
  }
}

/**
 * Regra financeira opcional (configurável por empresa): boletos passam a contar a partir da entrega.
 * Mantém o prazo original (dias entre a emissão do pedido e cada vencimento) e reancora na data entregue.
 */
export async function applyBoletoAfterDelivery(policyId: string, deliveredAt: Date) {
  const policy = await prisma.policy.findUnique({ where: { id: policyId }, select: { startDate: true } });
  if (!policy) return 0;
  const boletos = await prisma.boleto.findMany({ where: { policyId, status: { in: ['PENDENTE', 'VENCIDO'] } } });
  let updated = 0;
  for (const b of boletos) {
    const offsetMs = b.dueDate.getTime() - policy.startDate.getTime();
    if (offsetMs < 0) continue;
    const newDue = new Date(deliveredAt.getTime() + offsetMs);
    // normaliza para meio-dia UTC (evita voltar um dia por fuso)
    newDue.setUTCHours(12, 0, 0, 0);
    await prisma.boleto.update({
      where: { id: b.id },
      data: {
        dueDate: newDue,
        status: 'PENDENTE',
        notes: [b.notes, 'Vencimento reajustado a partir da data de entrega.'].filter(Boolean).join('\n'),
      },
    });
    updated++;
  }
  return updated;
}
