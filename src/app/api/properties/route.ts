import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { ownerScope } from '@/lib/scope';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const { user } = await ownerScope();
  if (!user) return NextResponse.json({ error: 'Não autenticado' }, { status: 401 });

  const search = (req.nextUrl.searchParams.get('search') || '').trim();
  const status = (req.nextUrl.searchParams.get('status') || '').trim();
  const type = (req.nextUrl.searchParams.get('type') || '').trim();
  const purpose = (req.nextUrl.searchParams.get('purpose') || '').trim();

  const where: Record<string, unknown> = { orgId: user.orgId };
  if (status) where.status = status;
  if (type) where.type = type;
  if (purpose) where.purpose = purpose;
  if (search) {
    where.OR = [
      { code: { contains: search, mode: 'insensitive' } },
      { title: { contains: search, mode: 'insensitive' } },
      { neighborhood: { contains: search, mode: 'insensitive' } },
      { city: { contains: search, mode: 'insensitive' } },
    ];
  }

  const data = await prisma.property.findMany({
    where,
    include: { ownerClient: { select: { id: true, name: true, phone: true } } },
    orderBy: [{ status: 'asc' }, { createdAt: 'desc' }],
  });

  return NextResponse.json({ data });
}

export async function POST(req: NextRequest) {
  const { user } = await ownerScope();
  if (!user) return NextResponse.json({ error: 'Não autenticado' }, { status: 401 });

  const body = await req.json().catch(() => ({}));
  const neighborhood = String(body.neighborhood || '').trim();
  if (!neighborhood) {
    return NextResponse.json({ error: 'Informe o bairro do imóvel.' }, { status: 400 });
  }

  let code = String(body.code || '').trim().toUpperCase();
  if (!code) {
    const count = await prisma.property.count({ where: { orgId: user.orgId } });
    code = `IMV-${String(count + 1).padStart(4, '0')}`;
  }
  const dup = await prisma.property.findUnique({ where: { orgId_code: { orgId: user.orgId, code } } });
  if (dup) {
    return NextResponse.json({ error: `Já existe um imóvel com o código ${code}.` }, { status: 409 });
  }

  const property = await prisma.property.create({
    data: {
      orgId: user.orgId,
      code,
      title: body.title ? String(body.title).trim() : null,
      type: String(body.type || 'APARTAMENTO').toUpperCase(),
      purpose: String(body.purpose || 'VENDA').toUpperCase(),
      neighborhood,
      city: String(body.city || '').trim(),
      price: Math.max(0, Number(body.price) || 0),
      bedrooms: body.bedrooms !== '' && body.bedrooms != null ? Math.max(0, Math.round(Number(body.bedrooms))) : null,
      bathrooms: body.bathrooms !== '' && body.bathrooms != null ? Math.max(0, Math.round(Number(body.bathrooms))) : null,
      parkingSpaces: body.parkingSpaces !== '' && body.parkingSpaces != null ? Math.max(0, Math.round(Number(body.parkingSpaces))) : null,
      areaM2: body.areaM2 !== '' && body.areaM2 != null ? Math.max(0, Number(body.areaM2)) : null,
      status: String(body.status || 'DISPONIVEL').toUpperCase(),
      ownerClientId: body.ownerClientId || null,
      photoUrl: body.photoUrl ? String(body.photoUrl).trim() : null,
      notes: body.notes ? String(body.notes).trim() : null,
    },
    include: { ownerClient: { select: { id: true, name: true, phone: true } } },
  });

  return NextResponse.json({ property }, { status: 201 });
}
