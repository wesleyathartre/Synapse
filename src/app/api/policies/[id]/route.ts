import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { ownerScope } from '@/lib/scope';
import { toMoney, toCount } from '@/lib/validation';
import { parseDueDate } from '@/lib/domain-rules';

export async function PUT(req: NextRequest, { params }: { params: { id: string } }) {
  const { user, where } = await ownerScope();
  if (!user) return NextResponse.json({ error: 'Não autenticado' }, { status: 401 });
  const body = await req.json().catch(() => ({}));

  const existing = await prisma.policy.findFirst({ where: { id: params.id, ...where }, select: { id: true } });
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
  return NextResponse.json(policy);
}

export async function DELETE(_req: NextRequest, { params }: { params: { id: string } }) {
  const { user, where } = await ownerScope();
  if (!user) return NextResponse.json({ error: 'Não autenticado' }, { status: 401 });
  const existing = await prisma.policy.findFirst({
    where: { id: params.id, ...where },
    select: { id: true, _count: { select: { claims: true } } },
  });
  if (!existing) return NextResponse.json({ error: 'Registro não encontrado' }, { status: 404 });

  if (existing._count.claims > 0) {
    return NextResponse.json(
      { error: `Este registro possui ${existing._count.claims} sinistro(s) vinculado(s) e não pode ser excluído.` },
      { status: 409 },
    );
  }

  await prisma.$transaction([
    prisma.boleto.deleteMany({ where: { policyId: params.id } }),
    prisma.policy.delete({ where: { id: params.id } }),
  ]);
  return NextResponse.json({ ok: true });
}
