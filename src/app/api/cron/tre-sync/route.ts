/**
 * GET /api/cron/tre-sync
 * Reenvia ao TRE os pedidos com sincronização pendente (TRE fora do ar, não configurado etc.).
 * Proteção: Authorization: Bearer <CRON_SECRET>
 */
import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { sendDeliveryToTre, treConfigured } from '@/lib/tre';

export const dynamic = 'force-dynamic';
export const maxDuration = 30;

function isCronAuthorized(req: NextRequest): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return process.env.NODE_ENV !== 'production';
  return (req.headers.get('authorization') || '') === `Bearer ${secret}`;
}

export async function GET(req: NextRequest) {
  if (!isCronAuthorized(req)) return NextResponse.json({ error: 'Não autorizado' }, { status: 401 });
  if (!treConfigured()) return NextResponse.json({ ok: true, skipped: 'TRE não configurado' });

  const pending = await prisma.policy.findMany({
    where: { deliverySyncStatus: 'PENDING_SYNC', deliveryMode: 'ENTREGA', deliveryAttempts: { lt: 20 } },
    select: { id: true },
    take: 25,
    orderBy: { deliveryLastAttempt: 'asc' },
  });

  let sent = 0;
  let failed = 0;
  for (const p of pending) {
    const r = await sendDeliveryToTre(p.id);
    if (r.ok) sent++;
    else failed++;
  }
  return NextResponse.json({ ok: true, tentados: pending.length, enviados: sent, falhas: failed });
}
