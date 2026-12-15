import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { ownerScope } from '@/lib/scope';
import { toMoney } from '@/lib/validation';

export async function GET(_req: NextRequest, { params }: { params: { id: string } }) {
  const { user, where } = await ownerScope();
  if (!user) return NextResponse.json({ error: 'Não autenticado' }, { status: 401 });
  const lead = await prisma.lead.findFirst({ where: { id: params.id, ...where } });
  if (!lead) return NextResponse.json({ error: 'Lead não encontrado' }, { status: 404 });
  return NextResponse.json(lead);
}

export async function PUT(req: NextRequest, { params }: { params: { id: string } }) {
  const { user, where } = await ownerScope();
  if (!user) return NextResponse.json({ error: 'Não autenticado' }, { status: 401 });
  const body = await req.json().catch(() => ({}));

  const existing = await prisma.lead.findFirst({ where: { id: params.id, ...where } });
  if (!existing) return NextResponse.json({ error: 'Lead não encontrado' }, { status: 404 });

  const name = body.name !== undefined ? String(body.name).trim() : existing.name;
  const phone = body.phone !== undefined ? String(body.phone).trim() : existing.phone;
  if (!name || !phone) {
    return NextResponse.json({ error: 'Nome e telefone são obrigatórios.' }, { status: 400 });
  }

  const lead = await prisma.lead.update({
    where: { id: params.id },
    data: {
      name,
      email: body.email !== undefined ? (String(body.email || '').trim() || null) : existing.email,
      phone,
      source: body.source ?? existing.source,
      interest: body.interest ?? existing.interest,
      status: body.status ?? existing.status,
      temp: body.temp ?? existing.temp,
      notes: body.notes !== undefined ? (String(body.notes || '').trim() || null) : existing.notes,
      budget: body.budget !== undefined ? (body.budget === '' || body.budget === null ? null : Math.max(0, Number(body.budget))) : existing.budget,
      desiredNeighborhood: body.desiredNeighborhood !== undefined ? (String(body.desiredNeighborhood || '').trim() || null) : existing.desiredNeighborhood,
      desiredPropertyType: body.desiredPropertyType !== undefined ? (body.desiredPropertyType ? String(body.desiredPropertyType).trim().toUpperCase() : null) : existing.desiredPropertyType,
      desiredBedrooms: body.desiredBedrooms !== undefined ? (body.desiredBedrooms === '' || body.desiredBedrooms === null ? null : Math.max(0, Math.round(Number(body.desiredBedrooms)))) : existing.desiredBedrooms,
    },
  });
  return NextResponse.json(lead);
}

export async function PATCH(req: NextRequest, ctx: { params: { id: string } }) {
  return PUT(req, ctx);
}

// Converte lead em cliente + oportunidade no funil (idempotente e atômico)
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const { user, where } = await ownerScope();
  if (!user) return NextResponse.json({ error: 'Não autenticado' }, { status: 401 });

  const body = await req.json().catch(() => ({} as Record<string, unknown>));
  const initialPremium = toMoney(body.premium ?? body.value);
  const initialValue = toMoney(body.value ?? body.premium);
  const initialCommission = toMoney(body.commission);

  const lead = await prisma.lead.findFirst({ where: { id: params.id, ...where } });
  if (!lead) return NextResponse.json({ error: 'Lead não encontrado' }, { status: 404 });

  if (lead.status === 'CONVERTIDO') {
    return NextResponse.json({ error: 'Este lead já foi convertido.' }, { status: 409 });
  }

  const digits = (v: string | null | undefined) => (v || '').replace(/\D/g, '');
  const leadDigits = digits(lead.phone);

  try {
    const result = await prisma.$transaction(async (tx) => {
      // Lock otimista atômico: impede conversão dupla em cliques simultâneos
      const claimed = await tx.lead.updateMany({
        where: { id: lead.id, status: { not: 'CONVERTIDO' } },
        data: { status: 'CONVERTIDO' },
      });
      if (claimed.count === 0) {
        return null;
      }

      // Evita duplicar cliente na mesma corretora (por telefone normalizado ou e-mail)
      const orgClients = await tx.client.findMany({
        where: { orgId: lead.orgId },
        select: { id: true, name: true, phone: true, email: true },
      });

      const existingClient = orgClients.find((c) => {
        if (leadDigits.length >= 8 && digits(c.phone) === leadDigits) return true;
        if (c.phone === lead.phone) return true;
        if (lead.email && c.email && c.email.toLowerCase() === lead.email.toLowerCase()) return true;
        return false;
      });

      let reusedClient = false;
      const client = existingClient
        ? ((reusedClient = true), existingClient)
        : await tx.client.create({
            data: {
              name: lead.name,
              email: lead.email,
              phone: lead.phone,
              orgId: lead.orgId,
              ownerId: lead.ownerId || user.id,
            },
          });

      const deal = await tx.deal.create({
        data: {
          title: `${lead.interest} — ${lead.name}`,
          product: lead.interest,
          stage: 'NOVO',
          value: initialValue,
          premium: initialPremium,
          commission: initialCommission,
          clientId: client.id,
          clientName: client.name,
          clientPhone: client.phone,
          orgId: lead.orgId,
          ownerId: lead.ownerId || user.id,
        },
      });

      return { client, deal, reusedClient };
    });

    if (!result) {
      return NextResponse.json({ error: 'Este lead já foi convertido.' }, { status: 409 });
    }

    return NextResponse.json(result);
  } catch (err) {
    console.error('[leads:convert]', err);
    return NextResponse.json({ error: 'Não foi possível converter o lead. Tente novamente.' }, { status: 500 });
  }
}

export async function DELETE(_req: NextRequest, { params }: { params: { id: string } }) {
  const { user, where } = await ownerScope();
  if (!user) return NextResponse.json({ error: 'Não autenticado' }, { status: 401 });
  const existing = await prisma.lead.findFirst({ where: { id: params.id, ...where } });
  if (!existing) return NextResponse.json({ error: 'Lead não encontrado' }, { status: 404 });

  await prisma.$transaction([
    prisma.sdrConversation.deleteMany({ where: { leadId: params.id } }),
    prisma.activity.updateMany({ where: { leadId: params.id }, data: { leadId: null } }),
    prisma.lead.delete({ where: { id: params.id } }),
  ]);

  return NextResponse.json({ ok: true });
}
