import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { ownerScope } from '@/lib/scope';
import { toMoney, toCount } from '@/lib/validation';
import { parseDueDate } from '@/lib/domain-rules';
import { cancelDeliveryOnTre } from '@/lib/tre';
import { releaseOrderReservation, reserveForOrder, StockConflictError } from '@/lib/stock';

export async function PUT(req: NextRequest, { params }: { params: { id: string } }) {
  const { user, where } = await ownerScope();
  if (!user) return NextResponse.json({ error: 'Não autenticado' }, { status: 401 });
  const body = await req.json().catch(() => ({}));

  const existing = await prisma.policy.findFirst({
    where: { id: params.id, ...where },
    select: {
      id: true,
      orgId: true,
      number: true,
      product: true,
      quantity: true,
      stockReservedQty: true,
      stockAlert: true,
      status: true,
      treDeliveryId: true,
    },
  });
  if (!existing) return NextResponse.json({ error: 'Registro não encontrado' }, { status: 404 });

  const org = await prisma.organization.findUnique({
    where: { id: existing.orgId },
    select: { segment: true, stockRule: true },
  });

  const nextStatus = body.status ?? existing.status;
  const nextProduct = body.product ?? existing.product;
  const nextQty = body.quantity !== undefined
    ? (body.quantity === null || body.quantity === '' ? null : Math.max(0, Number(body.quantity) || 0))
    : existing.quantity;

  let policy: any;
  try {
    policy = await prisma.$transaction(async (tx) => {
      let stockReservedQty = existing.stockReservedQty;
      let stockAlert = existing.stockAlert;

      // Cancelamento libera toda reserva pendente
      if (nextStatus === 'CANCELADA' && existing.status !== 'CANCELADA' && existing.stockReservedQty > 0) {
        await releaseOrderReservation(tx, {
          orgId: existing.orgId,
          policyId: existing.id,
          policyNumber: existing.number,
          productCode: existing.product,
          reservedQty: existing.stockReservedQty,
          reason: 'cancelamento',
          userId: user.id,
          userName: user.name,
        });
        stockReservedQty = 0;
        stockAlert = null;
      } else if (
        org?.segment === 'INDUSTRIA_DISTRIBUIDORA' &&
        nextStatus !== 'CANCELADA' &&
        body.quantity !== undefined
      ) {
        // Edição de quantidade ajusta reserva pela diferença
        const targetQty = nextQty && nextQty > 0 ? nextQty : 0;
        const diff = Math.round((targetQty - existing.stockReservedQty) * 1000) / 1000;
        if (diff > 0) {
          const res = await reserveForOrder(tx, {
            orgId: existing.orgId,
            segment: org.segment,
            stockRule: org.stockRule || 'AVISAR',
            productCode: nextProduct,
            quantity: diff,
            policyId: existing.id,
            policyNumber: existing.number,
            userId: user.id,
            userName: user.name,
          });
          stockReservedQty = Math.round((existing.stockReservedQty + res.reservedQty) * 1000) / 1000;
          stockAlert = res.alert;
        } else if (diff < 0 && existing.stockReservedQty > 0) {
          const released = await releaseOrderReservation(tx, {
            orgId: existing.orgId,
            policyId: existing.id,
            policyNumber: existing.number,
            productCode: existing.product,
            reservedQty: existing.stockReservedQty,
            qtyToRelease: Math.abs(diff),
            reason: 'edicao',
            userId: user.id,
            userName: user.name,
          });
          stockReservedQty = Math.max(0, Math.round((existing.stockReservedQty - released) * 1000) / 1000);
          if (stockReservedQty === 0) stockAlert = null;
        }
      }

      return tx.policy.update({
        where: { id: params.id },
        data: {
          number: body.number,
          product: body.product,
          insurer: body.insurer,
          premium: toMoney(body.premium),
          commission: toMoney(body.commission),
          startDate: body.startDate ? (parseDueDate(body.startDate) || new Date(body.startDate)) : undefined,
          endDate: body.endDate ? (parseDueDate(body.endDate) || new Date(body.endDate)) : undefined,
          status: body.status,
          paymentType: body.paymentType || undefined,
          installments: body.installments ? toCount(body.installments) : undefined,
          quantity: body.quantity !== undefined ? nextQty : undefined,
          stockReservedQty,
          stockAlert,
          notes: body.notes ?? null,
        },
      });
    });
  } catch (err) {
    if (err instanceof StockConflictError) {
      return NextResponse.json({ error: err.message }, { status: 409 });
    }
    throw err;
  }

  if (body.status === 'CANCELADA' && existing.status !== 'CANCELADA' && existing.treDeliveryId) {
    await cancelDeliveryOnTre(params.id);
  }
  return NextResponse.json(policy);
}

export async function DELETE(_req: NextRequest, { params }: { params: { id: string } }) {
  const { user, where } = await ownerScope();
  if (!user) return NextResponse.json({ error: 'Não autenticado' }, { status: 401 });
  const existing = await prisma.policy.findFirst({
    where: { id: params.id, ...where },
    select: {
      id: true,
      orgId: true,
      number: true,
      product: true,
      stockReservedQty: true,
      treDeliveryId: true,
      deliveryStatus: true,
      _count: { select: { claims: true } },
    },
  });
  if (!existing) return NextResponse.json({ error: 'Registro não encontrado' }, { status: 404 });

  if (existing._count.claims > 0) {
    return NextResponse.json(
      { error: `Este registro possui ${existing._count.claims} sinistro(s) vinculado(s) e não pode ser excluído.` },
      { status: 409 },
    );
  }

  if (existing.treDeliveryId && !['CANCELADA', 'ENTREGUE'].includes(existing.deliveryStatus || '')) {
    const cancelRes = await cancelDeliveryOnTre(params.id);
    if (!cancelRes.ok) {
      return NextResponse.json(
        { error: cancelRes.error || 'Não foi possível cancelar a entrega vinculada no TRE.' },
        { status: 409 },
      );
    }
    if (cancelRes.occurrence) {
      return NextResponse.json(
        { error: 'A entrega já saiu para rota no TRE e foi marcada como ocorrência. Cancele ou resolva lá antes de excluir.' },
        { status: 409 },
      );
    }
  }

  await prisma.$transaction(async (tx) => {
    if (existing.stockReservedQty > 0) {
      await releaseOrderReservation(tx, {
        orgId: existing.orgId,
        policyId: existing.id,
        policyNumber: existing.number,
        productCode: existing.product,
        reservedQty: existing.stockReservedQty,
        reason: 'exclusao',
        userId: user.id,
        userName: user.name,
      });
    }
    await tx.boleto.deleteMany({ where: { policyId: params.id } });
    await tx.policy.delete({ where: { id: params.id } });
  });
  return NextResponse.json({ ok: true });
}
