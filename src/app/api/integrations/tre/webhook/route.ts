/**
 * POST /api/integrations/tre/webhook
 * Recebe mudanças de status de entrega do TRE.
 * Autenticação: assinatura HMAC-SHA256 (x-tre-signature) sobre `${x-tre-timestamp}.${corpo bruto}`.
 * Idempotente por evento_id; fora de ordem não regride estado final.
 */
import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { verifyWebhookSignature, isDeliveryStatus, logIntegration, applyBoletoAfterDelivery } from '@/lib/tre';
import { applyDeliveryStockWebhook } from '@/lib/stock';

export const dynamic = 'force-dynamic';

const FINAL = ['ENTREGUE', 'CANCELADA'];

export async function POST(req: NextRequest) {
  const raw = await req.text();

  const check = verifyWebhookSignature(
    process.env.TRE_WEBHOOK_SECRET,
    req.headers.get('x-tre-timestamp'),
    req.headers.get('x-tre-signature'),
    raw,
  );
  if (!check.ok) {
    await logIntegration({ direction: 'IN', endpoint: 'POST /api/integrations/tre/webhook', ok: false, statusCode: 401, message: `Assinatura rejeitada: ${check.reason}` });
    return NextResponse.json({ error: 'Assinatura inválida' }, { status: 401 });
  }

  let body: any;
  try {
    body = JSON.parse(raw);
  } catch {
    return NextResponse.json({ error: 'JSON inválido' }, { status: 400 });
  }

  const eventId = String(body.evento_id || '').trim();
  const pedidoId = String(body.pedido_id || '').trim();
  const status = String(body.status || '').trim().toUpperCase();
  const empresaId = String(body.empresa_id || '').trim();
  if (!eventId || !pedidoId || !isDeliveryStatus(status)) {
    return NextResponse.json({ error: 'Evento inválido' }, { status: 400 });
  }

  const policy = await prisma.policy.findUnique({ where: { id: pedidoId } });
  // Isolamento por empresa: pedido precisa pertencer à empresa informada
  if (!policy || (empresaId && policy.orgId !== empresaId)) {
    await logIntegration({ orgId: empresaId || null, direction: 'IN', endpoint: 'POST /api/integrations/tre/webhook', ref: pedidoId, ok: false, statusCode: 404, message: 'Pedido não encontrado para a empresa' });
    return NextResponse.json({ error: 'Pedido não encontrado' }, { status: 404 });
  }

  // Idempotência
  const dup = await prisma.deliveryEvent.findUnique({ where: { eventId } });
  if (dup) return NextResponse.json({ ok: true, duplicado: true });

  const occurredAt = body.ocorrido_em ? new Date(body.ocorrido_em) : new Date();
  const when = Number.isNaN(occurredAt.getTime()) ? new Date() : occurredAt;
  const partialDelivered = body.parcial?.entregue != null ? Number(body.parcial.entregue) : null;
  const reason = body.motivo ? String(body.motivo).slice(0, 120) : null;

  const currentFinal = FINAL.includes(policy.deliveryStatus || '');
  const data: Record<string, unknown> = { deliveryAttempts: policy.deliveryAttempts };
  if (!currentFinal || status === 'ENTREGUE') {
    data.deliveryStatus = status;
  }
  if (status === 'ENTREGUE') data.deliveredAt = when;
  if (body.entrega_id && !policy.treDeliveryId) data.treDeliveryId = String(body.entrega_id);
  data.deliverySyncStatus = 'SYNCED';
  data.deliverySyncError = null;

  let stockResult = { deducted: 0, released: 0 };
  try {
    stockResult = await prisma.$transaction(async (tx) => {
      await tx.deliveryEvent.create({
        data: {
          orgId: policy.orgId,
          policyId: policy.id,
          eventId,
          status,
          occurredAt: when,
          registeredBy: body.registrado_por ? String(body.registrado_por).slice(0, 120) : null,
          note: body.observacao ? String(body.observacao).slice(0, 500) : null,
          reason,
          proofUrl: body.canhoto_url ? String(body.canhoto_url).slice(0, 1000) : null,
          partialDelivered,
          partialTotal: body.parcial?.total != null ? Number(body.parcial.total) : null,
        },
      });

      await tx.policy.update({ where: { id: policy.id }, data });

      return applyDeliveryStockWebhook(tx, {
        policyId: policy.id,
        status,
        partialDelivered,
        reason,
      });
    });
  } catch (err: any) {
    if (err?.code === 'P2002') {
      return NextResponse.json({ ok: true, duplicado: true });
    }
    throw err;
  }

  // Regra financeira opcional (por empresa): boleto passa a contar a partir da entrega
  let boletosAjustados = 0;
  if (status === 'ENTREGUE' && !policy.deliveredAt) {
    const org = await prisma.organization.findUnique({ where: { id: policy.orgId }, select: { boletoAfterDelivery: true } });
    if (org?.boletoAfterDelivery) boletosAjustados = await applyBoletoAfterDelivery(policy.id, when);
  }

  const stockMsg =
    stockResult.deducted > 0
      ? ` · baixa estoque: ${stockResult.deducted}`
      : stockResult.released > 0
        ? ` · reserva liberada: ${stockResult.released}`
        : '';

  await logIntegration({
    orgId: policy.orgId,
    direction: 'IN',
    endpoint: 'POST /api/integrations/tre/webhook',
    ref: policy.number,
    ok: true,
    statusCode: 200,
    message: `Status ${status}${boletosAjustados ? ` · ${boletosAjustados} boleto(s) reajustado(s)` : ''}${stockMsg}`,
  });

  return NextResponse.json({ ok: true, stock: stockResult });
}
