import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { ownerScope } from '@/lib/scope';
import { toMoney, toCount } from '@/lib/validation';
import { parseDueDate } from '@/lib/domain-rules';
import { reserveForOrder, StockConflictError } from '@/lib/stock';

function computeStatus(endDate: Date): string {
  const now = new Date();
  const days = (endDate.getTime() - now.getTime()) / (1000 * 60 * 60 * 24);
  if (days < 0) return 'VENCIDA';
  if (days <= 30) return 'A_VENCER';
  return 'ATIVA';
}

export async function GET(req: NextRequest) {
  const { user, where } = await ownerScope();
  if (!user) return NextResponse.json({ error: 'Não autenticado' }, { status: 401 });

  const search = req.nextUrl.searchParams.get('search') || '';
  const status = req.nextUrl.searchParams.get('status') || '';
  const w: any = { ...where };
  if (status) w.status = status;
  if (search) {
    w.OR = [
      { number: { contains: search } },
      { clientName: { contains: search } },
    ];
  }

  const data = await prisma.policy.findMany({
    where: w,
    orderBy: { endDate: 'asc' },
  });
  return NextResponse.json({ data });
}

export async function POST(req: NextRequest) {
  const { user, where } = await ownerScope();
  if (!user) return NextResponse.json({ error: 'Não autenticado' }, { status: 401 });

  const body = await req.json().catch(() => ({}));
  if (!body.number || !body.clientId || !body.endDate) {
    return NextResponse.json(
      { error: 'Número, cliente e data são obrigatórios' },
      { status: 400 },
    );
  }

  const endDate = parseDueDate(body.endDate) || new Date(body.endDate);
  const client = await prisma.client.findFirst({ where: { id: body.clientId, ...where } });
  if (!client) return NextResponse.json({ error: 'Cliente não encontrado' }, { status: 404 });

  const org = await prisma.organization.findUnique({
    where: { id: user.orgId },
    select: { segment: true, stockRule: true },
  });
  const qty = body.quantity != null && body.quantity !== '' ? Math.max(0, Number(body.quantity) || 0) : null;

  try {
    const policy = await prisma.$transaction(async (tx) => {
      const created = await tx.policy.create({
        data: {
          number: body.number,
          product: body.product || 'AUTO',
          insurer: String(body.insurer || ''),
          clientId: body.clientId,
          clientName: client?.name || body.clientName || '',
          premium: toMoney(body.premium),
          commission: toMoney(body.commission),
          startDate: body.startDate ? (parseDueDate(body.startDate) || new Date(body.startDate)) : new Date(),
          endDate,
          status: computeStatus(endDate),
          orgId: user.orgId,
          ownerId: user.id,
          dealId: body.dealId || null,
          paymentType: body.paymentType || 'UNICO',
          installments: toCount(body.installments),
          quantity: qty && qty > 0 ? qty : null,
          notes: body.notes || null,
        },
      });

      const reservation = await reserveForOrder(tx, {
        orgId: user.orgId,
        segment: org?.segment || 'SEGUROS',
        stockRule: org?.stockRule || 'AVISAR',
        productCode: created.product,
        quantity: created.quantity,
        policyId: created.id,
        policyNumber: created.number,
        userId: user.id,
        userName: user.name,
      });

      if (reservation.reservedQty > 0 || reservation.alert) {
        return tx.policy.update({
          where: { id: created.id },
          data: {
            stockReservedQty: reservation.reservedQty,
            stockAlert: reservation.alert,
          },
        });
      }
      return created;
    });
    return NextResponse.json(policy, { status: 201 });
  } catch (err) {
    if (err instanceof StockConflictError) {
      return NextResponse.json({ error: err.message }, { status: 409 });
    }
    throw err;
  }
}
