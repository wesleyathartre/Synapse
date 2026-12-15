import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { ownerScope } from '@/lib/scope';

export async function PUT(req: NextRequest, { params }: { params: { id: string } }) {
  const { user } = await ownerScope();
  if (!user) return NextResponse.json({ error: 'Não autenticado' }, { status: 401 });

  const existing = await prisma.property.findFirst({ where: { id: params.id, orgId: user.orgId } });
  if (!existing) return NextResponse.json({ error: 'Imóvel não encontrado.' }, { status: 404 });

  const body = await req.json().catch(() => ({}));
  const property = await prisma.property.update({
    where: { id: existing.id },
    data: {
      title: body.title !== undefined ? (body.title ? String(body.title).trim() : null) : existing.title,
      type: body.type ? String(body.type).toUpperCase() : existing.type,
      purpose: body.purpose ? String(body.purpose).toUpperCase() : existing.purpose,
      neighborhood: body.neighborhood !== undefined ? String(body.neighborhood).trim() : existing.neighborhood,
      city: body.city !== undefined ? String(body.city).trim() : existing.city,
      price: body.price !== undefined ? Math.max(0, Number(body.price) || 0) : existing.price,
      bedrooms: body.bedrooms !== undefined ? (body.bedrooms === '' || body.bedrooms === null ? null : Math.max(0, Math.round(Number(body.bedrooms)))) : existing.bedrooms,
      bathrooms: body.bathrooms !== undefined ? (body.bathrooms === '' || body.bathrooms === null ? null : Math.max(0, Math.round(Number(body.bathrooms)))) : existing.bathrooms,
      parkingSpaces: body.parkingSpaces !== undefined ? (body.parkingSpaces === '' || body.parkingSpaces === null ? null : Math.max(0, Math.round(Number(body.parkingSpaces)))) : existing.parkingSpaces,
      areaM2: body.areaM2 !== undefined ? (body.areaM2 === '' || body.areaM2 === null ? null : Math.max(0, Number(body.areaM2))) : existing.areaM2,
      status: body.status ? String(body.status).toUpperCase() : existing.status,
      ownerClientId: body.ownerClientId !== undefined ? (body.ownerClientId || null) : existing.ownerClientId,
      photoUrl: body.photoUrl !== undefined ? (body.photoUrl ? String(body.photoUrl).trim() : null) : existing.photoUrl,
      notes: body.notes !== undefined ? (body.notes ? String(body.notes).trim() : null) : existing.notes,
    },
    include: { ownerClient: { select: { id: true, name: true, phone: true } } },
  });

  return NextResponse.json({ property });
}

export async function DELETE(_req: NextRequest, { params }: { params: { id: string } }) {
  const { user } = await ownerScope();
  if (!user) return NextResponse.json({ error: 'Não autenticado' }, { status: 401 });

  const existing = await prisma.property.findFirst({ where: { id: params.id, orgId: user.orgId } });
  if (!existing) return NextResponse.json({ error: 'Imóvel não encontrado.' }, { status: 404 });

  const [dealCount, visitCount] = await Promise.all([
    prisma.deal.count({ where: { orgId: user.orgId, propertyId: existing.id } }),
    prisma.activity.count({ where: { orgId: user.orgId, propertyId: existing.id } }),
  ]);
  if (dealCount > 0 || visitCount > 0) {
    return NextResponse.json(
      { error: `Este imóvel possui ${dealCount} atendimento(s) e ${visitCount} visita(s) vinculada(s). Marque como indisponível/vendido em vez de excluir.` },
      { status: 409 },
    );
  }

  await prisma.property.delete({ where: { id: existing.id } });
  return NextResponse.json({ ok: true });
}
