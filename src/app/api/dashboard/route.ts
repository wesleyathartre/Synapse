import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { ownerScope } from '@/lib/scope';
import { ACTIVE_POLICY_STATUSES } from '@/lib/domain-rules';

export async function GET() {
  const { user, where } = await ownerScope();
  if (!user) return NextResponse.json({ error: 'Não autenticado' }, { status: 401 });

  const now = new Date();
  const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);
  const in30 = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);
  const startOfDay = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const endOfDay = new Date(startOfDay.getTime() + 24 * 60 * 60 * 1000);

  const [
    openDeals,
    wonThisMonth,
    leadsCount,
    activePolicies,
    renewals,
    tasksToday,
    pipelineByStage,
    dealsByProduct,
    wonByMonth,
    receivableBoletos,
    manualPoliciesThisMonth,
    manualPoliciesByMonth,
  ] = await Promise.all([
    // Oportunidades abertas + soma do pipeline
    prisma.deal.aggregate({
      where: { ...where, status: 'OPEN' },
      _count: true,
      _sum: { value: true, premium: true, commission: true },
    }),
    // Ganhas no mês (comissão)
    prisma.deal.aggregate({
      where: { ...where, status: 'WON', updatedAt: { gte: startOfMonth } },
      _count: true,
      _sum: { commission: true, premium: true },
    }),
    // Leads em aberto
    prisma.lead.count({
      where: { ...where, status: { in: ['NOVO', 'EM_CONTATO', 'QUALIFICADO'] } },
    }),
    // Apólices ativas (critério único: ATIVA | A_VENCER | RENOVADA)
    prisma.policy.count({ where: { ...where, status: { in: [...ACTIVE_POLICY_STATUSES] } } }),
    // Renovações nos próximos 30 dias
    prisma.policy.findMany({
      where: { ...where, endDate: { gte: now, lte: in30 }, status: { not: 'CANCELADA' } },
      orderBy: { endDate: 'asc' },
      take: 8,
    }),
    // Tarefas de hoje pendentes
    prisma.activity.count({
      where: { ...where, done: false, dueDate: { gte: startOfDay, lt: endOfDay } },
    }),
    // Pipeline por etapa
    prisma.deal.groupBy({
      by: ['stage'],
      where: { ...where, status: 'OPEN' },
      _count: true,
      _sum: { premium: true },
    }),
    // Distribuição por produto (abertas)
    prisma.deal.groupBy({
      by: ['product'],
      where: { ...where, status: 'OPEN' },
      _count: true,
      _sum: { premium: true },
    }),
    // Ganhas por mês (últimos meses) — feito em memória
    prisma.deal.findMany({
      where: { ...where, status: 'WON' },
      select: { updatedAt: true, commission: true, premium: true },
    }),
    // Boletos em aberto (a receber + vencidos)
    prisma.boleto.aggregate({
      where: { ...where, status: { in: ['PENDENTE', 'VENCIDO'] } },
      _count: true,
      _sum: { amount: true },
    }),
    // Pedidos/apólices manuais (sem dealId) no mês para não duplicar com Deal WON
    prisma.policy.aggregate({
      where: { ...where, dealId: null, status: { not: 'CANCELADA' }, createdAt: { gte: startOfMonth } },
      _count: true,
      _sum: { commission: true, premium: true },
    }),
    // Pedidos/apólices manuais (sem dealId) para o gráfico dos últimos 6 meses
    prisma.policy.findMany({
      where: { ...where, dealId: null, status: { not: 'CANCELADA' } },
      select: { createdAt: true, commission: true, premium: true },
    }),
  ]);

  const org = await prisma.organization.findUnique({
    where: { id: user.orgId },
    select: { segment: true },
  });
  let lowStockCount = 0;
  let visitsWeekCount = 0;
  let availablePropertiesCount = 0;
  let staleLeadsCount = 0;

  if (org?.segment === 'INDUSTRIA_DISTRIBUIDORA') {
    const stockProducts = await prisma.product.findMany({
      where: { orgId: user.orgId, active: true, controlsStock: true },
      select: { physicalStock: true, reservedStock: true, minStock: true },
    });
    lowStockCount = stockProducts.filter((p) => {
      const available = p.physicalStock - p.reservedStock;
      return available <= 0 || (p.minStock > 0 && available <= p.minStock);
    }).length;
  } else if (org?.segment === 'IMOBILIARIA') {
    const in7 = new Date(startOfDay.getTime() + 7 * 24 * 60 * 60 * 1000);
    const fiveDaysAgo = new Date(now.getTime() - 5 * 24 * 60 * 60 * 1000);
    const [vw, ap, sl] = await Promise.all([
      prisma.activity.count({
        where: { ...where, type: 'VISITA', done: false, dueDate: { gte: startOfDay, lte: in7 } },
      }),
      prisma.property.count({ where: { orgId: user.orgId, status: 'DISPONIVEL' } }),
      prisma.lead.count({
        where: {
          ...where,
          status: { in: ['NOVO', 'EM_CONTATO', 'QUALIFICADO'] },
          updatedAt: { lt: fiveDaysAgo },
        },
      }),
    ]);
    visitsWeekCount = vw;
    availablePropertiesCount = ap;
    staleLeadsCount = sl;
  }

  // Agrega ganhas por mês (últimos 6 meses)
  const months: { key: string; label: string; comissao: number; premio: number }[] = [];
  for (let i = 5; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    const key = `${d.getFullYear()}-${d.getMonth()}`;
    const label = d.toLocaleDateString('pt-BR', { month: 'short' });
    months.push({ key, label, comissao: 0, premio: 0 });
  }
  for (const w of wonByMonth) {
    const d = new Date(w.updatedAt);
    const key = `${d.getFullYear()}-${d.getMonth()}`;
    const m = months.find((x) => x.key === key);
    if (m) {
      m.comissao += w.commission || 0;
      m.premio += w.premium || 0;
    }
  }
  for (const p of manualPoliciesByMonth) {
    const d = new Date(p.createdAt);
    const key = `${d.getFullYear()}-${d.getMonth()}`;
    const m = months.find((x) => x.key === key);
    if (m) {
      m.comissao += p.commission || 0;
      m.premio += p.premium || 0;
    }
  }

  return NextResponse.json({
    kpis: {
      pipelineValue: openDeals._sum.premium || 0,
      openDeals: openDeals._count || 0,
      commissionMonth: (wonThisMonth._sum.commission || 0) + (manualPoliciesThisMonth._sum.commission || 0),
      wonPremiumMonth: (wonThisMonth._sum.premium || 0) + (manualPoliciesThisMonth._sum.premium || 0),
      wonMonth: (wonThisMonth._count || 0) + (manualPoliciesThisMonth._count || 0),
      leads: leadsCount,
      activePolicies,
      tasksToday,
      renewalsCount: renewals.length,
      receivableAmount: receivableBoletos._sum.amount || 0,
      receivableCount: receivableBoletos._count || 0,
      lowStockCount,
      visitsWeekCount,
      availablePropertiesCount,
      staleLeadsCount,
    },
    renewals,
    pipelineByStage,
    dealsByProduct,
    wonByMonth: months.map((m) => ({ mes: m.label, comissao: Math.round(m.comissao), premio: Math.round(m.premio) })),
  });
}
