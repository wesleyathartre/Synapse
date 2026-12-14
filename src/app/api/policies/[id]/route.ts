import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { ownerScope } from '@/lib/scope';
import { toMoney, toCount } from '@/lib/validation';
import { parseDueDate } from '@/lib/domain-rules';
import { cancelDeliveryOnTre } from '@/lib/tre';

export async function PUT(req: NextRequest, { params }: { params: { id: string } }) {
  const { user, where } = await ownerScope();
  if (!user) return NextResponse.json({ error: 'Não autenticado' }, { status: 401 });
  const body = await req.json().catch(() => ({}));

  const existing = await prisma.policy.findFirst({ where: { id: params.id, ...where }, select: { id: true, status: true, treDeliveryId: true } });
  if (!existing) return NextResponse.json({ error: 'Registro não encontrado' }, { status: 404 });

  const policy = await prisma.policy.update({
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
      notes: body.notes ?? null,
    },
  });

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
    select: { id: true, treDeliveryId: true, deliveryStatus: true, _count: { select: { claims: true } } },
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

  await prisma.$transaction([
    prisma.boleto.deleteMany({ where: { policyId: params.id } }),
    prisma.policy.delete({ where: { id: params.id } }),
  ]);
  return NextResponse.json({ ok: true });
}
