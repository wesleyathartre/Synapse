import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { ownerScope } from '@/lib/scope';
import { toMoney, toPercent } from '@/lib/validation';

export async function GET(req: NextRequest) {
  const { user, where } = await ownerScope();
  if (!user) return NextResponse.json({ error: 'Não autenticado' }, { status: 401 });

  const status = req.nextUrl.searchParams.get('status') || 'OPEN';
  const w: any = { ...where };
  if (status !== 'ALL') {
    const list = status.split(',').map((s) => s.trim()).filter(Boolean);
    w.status = list.length > 1 ? { in: list } : list[0];
  }

  const data = await prisma.deal.findMany({
    where: w,
    orderBy: [{ stage: 'asc' }, { order: 'asc' }, { createdAt: 'desc' }],
  });
  return NextResponse.json({ data });
}

export async function POST(req: NextRequest) {
  const { user } = await ownerScope();
  if (!user) return NextResponse.json({ error: 'Não autenticado' }, { status: 401 });

  const body = await req.json().catch(() => ({}));
  if (!body.clientName) {
    return NextResponse.json({ error: 'Informe o cliente' }, { status: 400 });
  }

  const qtyNum = body.quantity !== undefined && body.quantity !== '' && body.quantity !== null
    ? Math.round(Number(body.quantity))
    : null;
  const quantity = qtyNum && Number.isFinite(qtyNum) && qtyNum > 0 ? Math.min(qtyNum, 10_000_000) : null;

  const product = body.product || 'AUTO';
  const deal = await prisma.deal.create({
    data: {
      title: body.title || `${product} — ${body.clientName}`,
      product,
      stage: body.stage || 'NOVO',
      value: toMoney(body.value),
      premium: toMoney(body.premium),
      commission: toMoney(body.commission),
      probability: toPercent(body.probability, 50),
      expectedCloseDate: body.expectedCloseDate ? new Date(body.expectedCloseDate) : null,
      quantity,
      notes: typeof body.notes === 'string' && body.notes.trim() ? body.notes.trim() : null,
      clientId: body.clientId || null,
      propertyId: body.propertyId || null,
      clientName: body.clientName,
      clientPhone: body.clientPhone || null,
      orgId: user.orgId,
      ownerId: user.id,
    },
  });
  return NextResponse.json(deal, { status: 201 });
}
