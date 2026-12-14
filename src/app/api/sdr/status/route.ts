import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { ownerScope } from '@/lib/scope';

// GET /api/sdr/status — estado operacional e conversas do SDR da corretora (sem expor tokens)
export async function GET() {
  const { user, where } = await ownerScope();
  if (!user) return NextResponse.json({ error: 'Não autenticado' }, { status: 401 });

  const [config, conversations, totalCount, activeCount, transferredCount] = await Promise.all([
    prisma.sdrConfig.findFirst({
      where: { orgId: user.orgId },
      select: { active: true, welcomeMessage: true, handoffThreshold: true, updatedAt: true },
    }),
    prisma.sdrConversation.findMany({
      where,
      orderBy: { updatedAt: 'desc' },
      take: 25,
      select: {
        id: true,
        channel: true,
        phone: true,
        state: true,
        score: true,
        classification: true,
        active: true,
        transferredAt: true,
        updatedAt: true,
        lead: { select: { id: true, name: true, status: true } },
      },
    }),
    prisma.sdrConversation.count({ where }),
    prisma.sdrConversation.count({ where: { ...where, active: true } }),
    prisma.sdrConversation.count({ where: { ...where, transferredAt: { not: null } } }),
  ]);

  const whatsappConfigured = Boolean(
    process.env.WHATSAPP_ACCESS_TOKEN &&
    process.env.WHATSAPP_PHONE_NUMBER_ID &&
    process.env.WHATSAPP_VERIFY_TOKEN,
  );

  return NextResponse.json({
    whatsappConfigured,
    config: {
      active: config?.active ?? false,
      welcomeMessage: config?.welcomeMessage ?? '',
      handoffThreshold: config?.handoffThreshold ?? 60,
    },
    stats: {
      total: totalCount,
      active: activeCount,
      transferred: transferredCount,
    },
    conversations,
  });
}

// PATCH /api/sdr/status — liga/desliga ou ajusta mensagem inicial do SDR da corretora
export async function PATCH(req: NextRequest) {
  const { user } = await ownerScope();
  if (!user) return NextResponse.json({ error: 'Não autenticado' }, { status: 401 });
  if (user.role !== 'ADMIN' && user.role !== 'OWNER') {
    return NextResponse.json({ error: 'Apenas administradores podem alterar o SDR.' }, { status: 403 });
  }

  const body = await req.json().catch(() => ({} as Record<string, unknown>));
  const data: Record<string, unknown> = {};
  if (typeof body.active === 'boolean') data.active = body.active;
  if (typeof body.welcomeMessage === 'string') {
    data.welcomeMessage = body.welcomeMessage.trim().slice(0, 500) || null;
  }
  if (body.handoffThreshold !== undefined) {
    const threshold = Math.min(100, Math.max(0, Number(body.handoffThreshold) || 60));
    data.handoffThreshold = threshold;
  }

  const existing = await prisma.sdrConfig.findFirst({ where: { orgId: user.orgId } });
  const updated = existing
    ? await prisma.sdrConfig.update({ where: { id: existing.id }, data })
    : await prisma.sdrConfig.create({
        data: {
          orgId: user.orgId,
          ownerId: user.id,
          active: Boolean(data.active),
          welcomeMessage: (data.welcomeMessage as string | null) ?? null,
          handoffThreshold: (data.handoffThreshold as number) ?? 60,
        },
      });

  return NextResponse.json({
    active: updated.active,
    welcomeMessage: updated.welcomeMessage ?? '',
    handoffThreshold: updated.handoffThreshold,
  });
}
