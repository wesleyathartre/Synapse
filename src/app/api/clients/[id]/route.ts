import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { ownerScope } from '@/lib/scope';

export async function GET(_req: NextRequest, { params }: { params: { id: string } }) {
  const { user, where } = await ownerScope();
  if (!user) return NextResponse.json({ error: 'Não autenticado' }, { status: 401 });
  const client = await prisma.client.findFirst({
    where: { id: params.id, ...where },
    include: {
      deals: { orderBy: { createdAt: 'desc' } },
      policies: {
        orderBy: { endDate: 'asc' },
        include: {
          _count: { select: { attachments: true } },
          deliveryEvents: { orderBy: { occurredAt: 'desc' }, take: 10 },
        },
      },
      boletos: { orderBy: { dueDate: 'asc' } },
      claims: { orderBy: { createdAt: 'desc' } },
    },
  });
  if (!client) return NextResponse.json({ error: 'Cliente não encontrado' }, { status: 404 });

  // Activity não tem @relation com Client no schema (só tem clientId como campo).
  // Busca separada para manter o histórico de atividades na ficha 360°.
  const activities = await prisma.activity.findMany({
    where: { clientId: params.id, ...where },
    orderBy: { dueDate: 'desc' },
    take: 20,
  });

  return NextResponse.json({ ...client, activities });
}

export async function PUT(req: NextRequest, { params }: { params: { id: string } }) {
  const { user, where } = await ownerScope();
  if (!user) return NextResponse.json({ error: 'Não autenticado' }, { status: 401 });
  const body = await req.json().catch(() => ({}));

  const existing = await prisma.client.findFirst({ where: { id: params.id, ...where } });
  if (!existing) return NextResponse.json({ error: 'Cliente não encontrado' }, { status: 404 });

  const name = body.name !== undefined ? String(body.name).trim() : existing.name;
  const phone = body.phone !== undefined ? String(body.phone).trim() : existing.phone;
  if (!name || !phone) {
    return NextResponse.json({ error: 'Nome e telefone são obrigatórios.' }, { status: 400 });
  }

  const client = await prisma.client.update({
    where: { id: params.id },
    data: {
      name,
      email: body.email !== undefined ? (String(body.email || '').trim() || null) : existing.email,
      phone,
      cpfCnpj: body.cpfCnpj !== undefined ? (String(body.cpfCnpj || '').trim() || null) : existing.cpfCnpj,
      birthDate: body.birthDate !== undefined ? (body.birthDate ? new Date(body.birthDate) : null) : existing.birthDate,
      address: body.address !== undefined ? (String(body.address || '').trim() || null) : existing.address,
      city: body.city !== undefined ? (String(body.city || '').trim() || null) : existing.city,
      state: body.state !== undefined ? (body.state ? String(body.state).toUpperCase().slice(0, 2) : null) : existing.state,
      notes: body.notes !== undefined ? (String(body.notes || '').trim() || null) : existing.notes,
    },
  });
  return NextResponse.json(client);
}

export async function DELETE(_req: NextRequest, { params }: { params: { id: string } }) {
  const { user, where } = await ownerScope();
  if (!user) return NextResponse.json({ error: 'Não autenticado' }, { status: 401 });
  const existing = await prisma.client.findFirst({
    where: { id: params.id, ...where },
    select: {
      id: true,
      orgId: true,
      _count: { select: { policies: true, boletos: true, claims: true } },
    },
  });
  if (!existing) return NextResponse.json({ error: 'Cliente não encontrado' }, { status: 404 });

  const { policies, boletos, claims } = existing._count;
  if (policies > 0 || boletos > 0 || claims > 0) {
    const org = await prisma.organization.findUnique({ where: { id: existing.orgId }, select: { segment: true } });
    const itemWord = org?.segment === 'INDUSTRIA_DISTRIBUIDORA' ? 'pedido(s)' : 'apólice(s)';
    const parts: string[] = [];
    if (policies > 0) parts.push(`${policies} ${itemWord}`);
    if (boletos > 0) parts.push(`${boletos} boleto(s)`);
    if (claims > 0) parts.push(`${claims} sinistro(s)`);
    return NextResponse.json(
      {
        error: `Este cliente possui ${parts.join(', ')} vinculado(s) e não pode ser excluído.`,
      },
      { status: 409 },
    );
  }

  await prisma.$transaction([
    prisma.deal.updateMany({ where: { clientId: params.id }, data: { clientId: null } }),
    prisma.activity.updateMany({ where: { clientId: params.id }, data: { clientId: null } }),
    prisma.client.delete({ where: { id: params.id } }),
  ]);

  return NextResponse.json({ ok: true });
}
