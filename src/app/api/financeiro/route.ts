import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { ownerScope } from '@/lib/scope';
import { ACTIVE_POLICY_STATUSES, todayBounds, isBoletoOverdue } from '@/lib/domain-rules';
import { normalizeSegment } from '@/lib/segment';

export async function GET() {
  const { user, where } = await ownerScope();
  if (!user) return NextResponse.json({ error: 'Não autenticado' }, { status: 401 });

  const now = new Date();
  const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);
  const { startOfToday } = todayBounds(now);

  // Carteira ativa (apólices vigentes) — critério único compartilhado com Dashboard e Assistente
  const activeStatus = { in: [...ACTIVE_POLICY_STATUSES] };

  const [carteira, mesAtual, policies, allBoletos, org] = await Promise.all([
    // Totais da carteira ativa
    prisma.policy.aggregate({
      where: { ...where, status: activeStatus },
      _count: true,
      _sum: { premium: true, commission: true },
    }),
    // Comissão de apólices emitidas no mês (somente contratos vigentes)
    prisma.policy.aggregate({
      where: { ...where, status: activeStatus, createdAt: { gte: startOfMonth } },
      _sum: { premium: true, commission: true },
    }),
    // Apólices para agregar por seguradora e por mês
    prisma.policy.findMany({
      where: { ...where, status: activeStatus },
      select: { insurer: true, premium: true, commission: true, createdAt: true },
    }),
    // Boletos para calcular recebido / a receber / vencido pelo mesmo critério da tela Boletos
    prisma.boleto.findMany({
      where: { ...where, status: { in: ['PAGO', 'PENDENTE', 'VENCIDO'] } },
      select: { status: true, dueDate: true, amount: true },
    }),
    prisma.organization.findUnique({ where: { id: user.orgId }, select: { segment: true } }),
  ]);

  const isSeguros = normalizeSegment(org?.segment) === 'SEGUROS';
  const fallbackSupplier = isSeguros ? 'Sem seguradora' : 'Sem fornecedor';

  // Agrupa por seguradora / fornecedor
  const insurerMap = new Map<string, { insurer: string; premium: number; commission: number; count: number }>();
  for (const p of policies) {
    const key = p.insurer?.trim() || fallbackSupplier;
    const cur = insurerMap.get(key) || { insurer: key, premium: 0, commission: 0, count: 0 };
    cur.premium += p.premium || 0;
    cur.commission += p.commission || 0;
    cur.count += 1;
    insurerMap.set(key, cur);
  }
  const byInsurer = Array.from(insurerMap.values())
    .map((x) => ({ ...x, premium: Math.round(x.premium), commission: Math.round(x.commission) }))
    .sort((a, b) => (isSeguros ? b.commission - a.commission : b.premium - a.premium));

  // Agrupa por mês (últimos 6 meses)
  const months: { key: string; mes: string; comissao: number; premio: number }[] = [];
  for (let i = 5; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    const key = `${d.getFullYear()}-${d.getMonth()}`;
    const mes = d.toLocaleDateString('pt-BR', { month: 'short' });
    months.push({ key, mes, comissao: 0, premio: 0 });
  }
  for (const p of policies) {
    const d = new Date(p.createdAt);
    const key = `${d.getFullYear()}-${d.getMonth()}`;
    const m = months.find((x) => x.key === key);
    if (m) {
      m.comissao += p.commission || 0;
      m.premio += p.premium || 0;
    }
  }

  // Boletos (regra única: PENDENTE com vencimento < hoje conta como vencido igual à tela Boletos)
  let recebido = 0, recebidoCount = 0;
  let aReceber = 0, aReceberCount = 0;
  let vencido = 0, vencidoCount = 0;

  for (const b of allBoletos) {
    const amt = b.amount || 0;
    if (b.status === 'PAGO') {
      recebido += amt;
      recebidoCount += 1;
    } else if (isBoletoOverdue(b, startOfToday)) {
      vencido += amt;
      vencidoCount += 1;
    } else {
      aReceber += amt;
      aReceberCount += 1;
    }
  }

  return NextResponse.json({
    totals: {
      premium: Math.round(carteira._sum.premium || 0),
      commission: Math.round(carteira._sum.commission || 0),
      policies: carteira._count || 0,
      commissionMonth: Math.round(mesAtual._sum.commission || 0),
      premiumMonth: Math.round(mesAtual._sum.premium || 0),
    },
    boletos: {
      recebido: Math.round(recebido),
      recebidoCount,
      aReceber: Math.round(aReceber),
      aReceberCount,
      vencido: Math.round(vencido),
      vencidoCount,
    },
    byInsurer,
    byMonth: months.map((m) => ({ mes: m.mes, comissao: Math.round(m.comissao), premio: Math.round(m.premio) })),
  });
}
