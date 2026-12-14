import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { ownerScope } from '@/lib/scope';
import { toMoney } from '@/lib/validation';
import { parseDueDate, todayBounds, isBoletoOverdue } from '@/lib/domain-rules';

// ── helpers ──────────────────────────────────────────────────────────────────

/** Retorna datas de parcelas baseado na periodicidade */
function buildInstallmentDates(
  startDate: Date,
  paymentType: string,
  installments: number,
): Date[] {
  const dates: Date[] = [];
  const intervalMonths: Record<string, number> = {
    MENSAL: 1,
    TRIMESTRAL: 3,
    SEMESTRAL: 6,
    ANUAL: 12,
    UNICO: 0,
  };
  const interval = intervalMonths[paymentType] ?? 1;
  if (interval === 0 || installments <= 1) {
    dates.push(new Date(startDate));
    return dates;
  }
  for (let i = 0; i < installments; i++) {
    const d = new Date(startDate);
    d.setUTCMonth(d.getUTCMonth() + i * interval);
    dates.push(d);
  }
  return dates;
}

// ── GET /api/boletos ──────────────────────────────────────────────────────────
export async function GET(req: NextRequest) {
  const { user, where } = await ownerScope();
  if (!user) return NextResponse.json({ error: 'Não autenticado' }, { status: 401 });

  const params = req.nextUrl.searchParams;
  const range  = params.get('range');   // 'week' | 'today' | 'overdue' | 'all' | ''
  const status = params.get('status');  // PENDENTE | PAGO | VENCIDO | CANCELADO
  const search = params.get('search') || '';

  const { startOfToday, endOfToday, endIn3Days, endIn7Days } = todayBounds();
  const w: any = { ...where };

  if (status) {
    w.status = status;
  }

  if (range === 'week') {
    w.dueDate = { gte: startOfToday, lte: endIn7Days };
    if (!status) w.status = { in: ['PENDENTE', 'VENCIDO'] };
  } else if (range === 'today') {
    w.dueDate = { gte: startOfToday, lte: endOfToday };
    if (!status) w.status = { in: ['PENDENTE', 'VENCIDO'] };
  } else if (range === 'overdue') {
    if (!status) {
      w.OR = [
        { status: 'VENCIDO' },
        { status: 'PENDENTE', dueDate: { lt: startOfToday } },
      ];
    } else {
      w.dueDate = { lt: startOfToday };
    }
  }

  if (search) {
    const searchOr = [
      { clientName: { contains: search, mode: 'insensitive' } },
      { description: { contains: search, mode: 'insensitive' } },
    ];
    if (w.OR) {
      w.AND = [{ OR: w.OR }, { OR: searchOr }];
      delete w.OR;
    } else {
      w.OR = searchOr;
    }
  }

  const [data, openBoletos] = await Promise.all([
    prisma.boleto.findMany({
      where: w,
      orderBy: { dueDate: 'asc' },
      include: {
        client: { select: { id: true, name: true, email: true, phone: true } },
        policy: { select: { id: true, number: true, product: true } },
      },
    }),
    // Resumo global da carteira (independente do filtro da tabela, igual ao Financeiro)
    prisma.boleto.findMany({
      where: { ...where, status: { in: ['PENDENTE', 'VENCIDO'] } },
      select: { status: true, dueDate: true, amount: true },
    }),
  ]);

  let overdue = 0;
  let today = 0;
  let in3days = 0;
  let week = 0;
  let totalAmount = 0;

  for (const b of openBoletos) {
    const due = new Date(b.dueDate);
    totalAmount += b.amount || 0;
    if (isBoletoOverdue(b, startOfToday)) {
      overdue += 1;
    } else if (due >= startOfToday && due <= endOfToday) {
      today += 1;
    } else if (due > endOfToday && due <= endIn3Days) {
      in3days += 1;
    } else if (due > endIn3Days && due <= endIn7Days) {
      week += 1;
    }
  }

  return NextResponse.json({
    data,
    stats: {
      overdue,
      today,
      in3days,
      week,
      totalAmount: Math.round(totalAmount * 100) / 100,
    },
  });
}

// ── POST /api/boletos ─────────────────────────────────────────────────────────
export async function POST(req: NextRequest) {
  const { user, where } = await ownerScope();
  if (!user) return NextResponse.json({ error: 'Não autenticado' }, { status: 401 });

  const body = await req.json().catch(() => ({}));

  // Validações básicas
  if (!body.clientId || !body.description || !body.amount || !body.dueDate) {
    return NextResponse.json(
      { error: 'Cliente, descrição, valor e data de vencimento são obrigatórios' },
      { status: 400 },
    );
  }

  const amount = toMoney(body.amount);
  if (amount <= 0) {
    return NextResponse.json({ error: 'Valor do boleto inválido.' }, { status: 400 });
  }

  const client = await prisma.client.findFirst({ where: { id: body.clientId, ...where } });
  if (!client) return NextResponse.json({ error: 'Cliente não encontrado' }, { status: 404 });

  // ── Modo AUTO: gera parcelas a partir de uma apólice ──
  if (body.fromPolicy && body.policyId) {
    const policy = await prisma.policy.findFirst({ where: { id: body.policyId, ...where } });
    if (!policy) return NextResponse.json({ error: 'Registro vinculado não encontrado' }, { status: 404 });

    const dates = buildInstallmentDates(
      parseDueDate(body.dueDate),
      policy.paymentType,
      policy.installments,
    );

    const created = await prisma.$transaction(
      dates.map((date, i) =>
        prisma.boleto.create({
          data: {
            clientId: client.id,
            clientName: client.name,
            policyId: policy.id,
            orgId: user.orgId,
            ownerId: user.id,
            description: `Parcela ${i + 1}/${dates.length} — ${body.description || policy.number}`,
            amount,
            dueDate: date,
            status: 'PENDENTE',
            barcode: body.barcode || null,
            notes: body.notes || null,
            origin: 'AUTO',
            installmentNumber: i + 1,
            installmentTotal: dates.length,
          },
        }),
      ),
    );

    return NextResponse.json({ created, count: created.length }, { status: 201 });
  }

  // ── Modo MANUAL: cria um boleto único ──
  const boleto = await prisma.boleto.create({
    data: {
      clientId: client.id,
      clientName: client.name,
      policyId: body.policyId || null,
      dealId: body.dealId || null,
      orgId: user.orgId,
      ownerId: user.id,
      description: body.description,
      amount,
      dueDate: parseDueDate(body.dueDate),
      status: 'PENDENTE',
      barcode: body.barcode || null,
      notes: body.notes || null,
      origin: 'MANUAL',
    },
  });

  return NextResponse.json(boleto, { status: 201 });
}
