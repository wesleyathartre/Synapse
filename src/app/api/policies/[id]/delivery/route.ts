import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { ownerScope } from '@/lib/scope';
import { sendDeliveryToTre, treConfigured } from '@/lib/tre';

export const dynamic = 'force-dynamic';

async function loadPolicy(id: string, where: Record<string, unknown>) {
  return prisma.policy.findFirst({ where: { id, ...where } });
}

// GET — status da entrega + histórico
export async function GET(_req: NextRequest, { params }: { params: { id: string } }) {
  const { user, where } = await ownerScope();
  if (!user) return NextResponse.json({ error: 'Não autenticado' }, { status: 401 });

  const policy = await loadPolicy(params.id, where);
  if (!policy) return NextResponse.json({ error: 'Pedido não encontrado' }, { status: 404 });

  const events = await prisma.deliveryEvent.findMany({
    where: { policyId: policy.id },
    orderBy: { occurredAt: 'desc' },
    take: 50,
  });

  return NextResponse.json({
    delivery: {
      mode: policy.deliveryMode,
      address: policy.deliveryAddress,
      city: policy.deliveryCity,
      state: policy.deliveryState,
      zip: policy.deliveryZip,
      window: policy.deliveryWindow,
      date: policy.deliveryDate,
      notes: policy.deliveryNotes,
      status: policy.deliveryStatus,
      syncStatus: policy.deliverySyncStatus,
      syncError: policy.deliverySyncError,
      deliveredAt: policy.deliveredAt,
      sentToTre: !!policy.treDeliveryId,
    },
    events,
  });
}

// POST — define entrega/retirada e envia ao TRE (idempotente: reenviar não duplica)
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const { user, where } = await ownerScope();
  if (!user) return NextResponse.json({ error: 'Não autenticado' }, { status: 401 });

  const policy = await loadPolicy(params.id, where);
  if (!policy) return NextResponse.json({ error: 'Pedido não encontrado' }, { status: 404 });

  const org = await prisma.organization.findUnique({
    where: { id: policy.orgId },
    select: { segment: true, treEnabled: true },
  });
  if (!org || org.segment !== 'INDUSTRIA_DISTRIBUIDORA') {
    return NextResponse.json({ error: 'Entrega não está disponível para este segmento.' }, { status: 400 });
  }
  if (!org.treEnabled) {
    return NextResponse.json({ error: 'O módulo de entrega (TRE) não está ativado para esta empresa.' }, { status: 403 });
  }
  if (policy.status === 'CANCELADA') {
    return NextResponse.json({ error: 'Pedido cancelado não pode ser enviado para entrega.' }, { status: 400 });
  }

  const body = await req.json().catch(() => ({}));
  const mode = String(body.mode || 'ENTREGA').toUpperCase();

  // Retirada no local: registra e NÃO envia ao TRE
  if (mode === 'RETIRADA') {
    if (policy.treDeliveryId && !['CANCELADA', 'ENTREGUE'].includes(policy.deliveryStatus || '')) {
      return NextResponse.json(
        { error: 'Este pedido já foi enviado ao TRE. Cancele a entrega antes de marcar como retirada.' },
        { status: 409 },
      );
    }
    await prisma.policy.update({
      where: { id: policy.id },
      data: { deliveryMode: 'RETIRADA', deliveryStatus: null, deliverySyncStatus: null, deliverySyncError: null },
    });
    return NextResponse.json({ ok: true, mode: 'RETIRADA', sent: false });
  }

  if (mode !== 'ENTREGA') {
    return NextResponse.json({ error: 'Modo inválido.' }, { status: 400 });
  }

  // Endereço é o dado crítico: sem ele não envia
  const address = String(body.address ?? policy.deliveryAddress ?? '').trim();
  const city = String(body.city ?? policy.deliveryCity ?? '').trim();
  const state = String(body.state ?? policy.deliveryState ?? '').trim().toUpperCase().slice(0, 2);
  if (!address || !city || state.length !== 2) {
    return NextResponse.json(
      { error: 'Informe endereço, cidade e UF para enviar o pedido à entrega.' },
      { status: 400 },
    );
  }
  const date = body.date ? String(body.date).slice(0, 10) : policy.deliveryDate;
  if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return NextResponse.json({ error: 'Data de entrega inválida.' }, { status: 400 });
  }

  await prisma.policy.update({
    where: { id: policy.id },
    data: {
      deliveryMode: 'ENTREGA',
      deliveryAddress: address,
      deliveryCity: city,
      deliveryState: state,
      deliveryZip: String(body.zip ?? policy.deliveryZip ?? '').trim() || null,
      deliveryWindow: String(body.window ?? policy.deliveryWindow ?? '').trim() || null,
      deliveryDate: date || null,
      deliveryNotes: String(body.notes ?? policy.deliveryNotes ?? '').trim() || null,
    },
  });

  const result = await sendDeliveryToTre(policy.id);
  const fresh = await prisma.policy.findUnique({
    where: { id: policy.id },
    select: { deliveryStatus: true, deliverySyncStatus: true, deliverySyncError: true },
  });

  return NextResponse.json(
    {
      ok: result.ok,
      sent: result.ok,
      pending: !!result.pending,
      configured: treConfigured(),
      error: result.error || null,
      delivery: fresh,
    },
    { status: result.ok || result.pending ? 200 : 422 },
  );
}
