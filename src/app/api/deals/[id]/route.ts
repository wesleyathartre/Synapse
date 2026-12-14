import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { ownerScope } from '@/lib/scope';
import { toMoney, toPercent } from '@/lib/validation';

export async function GET(_req: NextRequest, { params }: { params: { id: string } }) {
  const { user, where } = await ownerScope();
  if (!user) return NextResponse.json({ error: 'Não autenticado' }, { status: 401 });
  const deal = await prisma.deal.findFirst({
    where: { id: params.id, ...where },
    include: { activities: { orderBy: { dueDate: 'asc' } } },
  });
  if (!deal) return NextResponse.json({ error: 'Oportunidade não encontrada' }, { status: 404 });
  return NextResponse.json(deal);
}

// Atualização geral OU mudança de etapa/ordem no kanban (drag & drop)
export async function PATCH(req: NextRequest, { params }: { params: { id: string } }) {
  const { user, where } = await ownerScope();
  if (!user) return NextResponse.json({ error: 'Não autenticado' }, { status: 401 });
  const body = await req.json().catch(() => ({}));

  const existing = await prisma.deal.findFirst({ where: { id: params.id, ...where }, select: { id: true } });
  if (!existing) return NextResponse.json({ error: 'Oportunidade não encontrada' }, { status: 404 });

  const data: any = {};
  if (body.stage !== undefined) {
    data.stage = body.stage;
    // Mover para GANHO fecha a oportunidade
    if (body.stage === 'GANHO') {
      data.status = 'WON';
      data.probability = 100;
    }
  }
  if (body.order !== undefined) data.order = Number.isFinite(Number(body.order)) ? Number(body.order) : 0;
  if (body.status !== undefined) data.status = body.status;
  if (body.lostReason !== undefined) data.lostReason = body.lostReason;

  const deal = await prisma.deal.update({ where: { id: params.id }, data });
  return NextResponse.json(deal);
}

export async function PUT(req: NextRequest, { params }: { params: { id: string } }) {
  const { user, where } = await ownerScope();
  if (!user) return NextResponse.json({ error: 'Não autenticado' }, { status: 401 });
  const body = await req.json().catch(() => ({}));

  const existing = await prisma.deal.findFirst({ where: { id: params.id, ...where }, select: { id: true } });
  if (!existing) return NextResponse.json({ error: 'Oportunidade não encontrada' }, { status: 404 });

  const deal = await prisma.deal.update({
    where: { id: params.id },
    data: {
      title: body.title,
      product: body.product,
      stage: body.stage,
      value: toMoney(body.value),
      premium: toMoney(body.premium),
      commission: toMoney(body.commission),
      probability: toPercent(body.probability, 0),
      expectedCloseDate: body.expectedCloseDate ? new Date(body.expectedCloseDate) : null,
      clientName: body.clientName,
      clientPhone: body.clientPhone ?? null,
    },
  });
  return NextResponse.json(deal);
}

export async function DELETE(_req: NextRequest, { params }: { params: { id: string } }) {
  const { user, where } = await ownerScope();
  if (!user) return NextResponse.json({ error: 'Não autenticado' }, { status: 401 });
  const existing = await prisma.deal.findFirst({ where: { id: params.id, ...where }, select: { id: true } });
  if (!existing) return NextResponse.json({ error: 'Oportunidade não encontrada' }, { status: 404 });
  await prisma.$transaction([
    prisma.activity.updateMany({ where: { dealId: params.id }, data: { dealId: null } }),
    prisma.boleto.updateMany({ where: { dealId: params.id }, data: { dealId: null } }),
    prisma.policy.updateMany({ where: { dealId: params.id }, data: { dealId: null } }),
    prisma.deal.delete({ where: { id: params.id } }),
  ]);
  return NextResponse.json({ ok: true });
}
