import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { requireOwner } from '@/lib/auth-guard';
import { treConfigured } from '@/lib/tre';

export const dynamic = 'force-dynamic';

// GET /api/platform/integrations/logs — log de integração (somente OWNER da plataforma)
export async function GET(req: NextRequest) {
  const guard = await requireOwner();
  if (!guard.ok) return NextResponse.json({ error: guard.error }, { status: guard.status });

  const orgId = req.nextUrl.searchParams.get('orgId') || undefined;
  const [logs, pendingSync, errors, delivered] = await Promise.all([
    prisma.integrationLog.findMany({
      where: orgId ? { orgId } : undefined,
      orderBy: { createdAt: 'desc' },
      take: 100,
    }),
    prisma.policy.count({ where: { deliverySyncStatus: 'PENDING_SYNC', ...(orgId ? { orgId } : {}) } }),
    prisma.policy.count({ where: { deliverySyncStatus: 'ERROR', ...(orgId ? { orgId } : {}) } }),
    prisma.policy.count({ where: { deliveryStatus: 'ENTREGUE', ...(orgId ? { orgId } : {}) } }),
  ]);

  return NextResponse.json({
    configured: {
      api: treConfigured(),
      webhook: !!process.env.TRE_WEBHOOK_SECRET,
    },
    summary: { pendingSync, errors, delivered },
    logs,
  });
}
