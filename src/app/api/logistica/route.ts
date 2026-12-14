import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { ownerScope } from '@/lib/scope';
import { treConfigured } from '@/lib/tre';

export const dynamic = 'force-dynamic';

// GET /api/logistica — entregas da empresa atual (somente INDUSTRIA_DISTRIBUIDORA com TRE ativo)
export async function GET() {
  const { user, where } = await ownerScope();
  if (!user) return NextResponse.json({ error: 'Não autenticado' }, { status: 401 });

  const org = await prisma.organization.findUnique({
    where: { id: user.orgId },
    select: { segment: true, treEnabled: true },
  });

  if (!org || org.segment !== 'INDUSTRIA_DISTRIBUIDORA' || !org.treEnabled) {
    return NextResponse.json(
      { error: 'Módulo Logística disponível apenas para empresas com entrega ativa.' },
      { status: 403 },
    );
  }

  const deliveries = await prisma.policy.findMany({
    where: {
      ...where,
      OR: [
        { deliveryMode: { not: null } },
        { deliveryStatus: { not: null } },
        { treDeliveryId: { not: null } },
      ],
    },
    orderBy: { updatedAt: 'desc' },
    take: 200,
    select: {
      id: true,
      number: true,
      clientId: true,
      clientName: true,
      premium: true,
      deliveryMode: true,
      deliveryAddress: true,
      deliveryCity: true,
      deliveryState: true,
      deliveryWindow: true,
      deliveryDate: true,
      deliveryStatus: true,
      deliverySyncStatus: true,
      deliverySyncError: true,
      deliveredAt: true,
      treDeliveryId: true,
      updatedAt: true,
      deliveryEvents: {
        orderBy: { occurredAt: 'desc' },
        take: 5,
        select: {
          id: true,
          status: true,
          occurredAt: true,
          note: true,
          reason: true,
          proofUrl: true,
        },
      },
    },
  });

  const treAppUrl = (process.env.TRE_APP_URL || process.env.NEXT_PUBLIC_TRE_APP_URL || '').trim() || null;

  return NextResponse.json({
    configured: treConfigured(user.orgId),
    treAppUrl,
    deliveries,
  });
}
