import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getSession } from '@/lib/auth';
import { getOrgAccess } from '@/lib/org-access';
import {
  calcAvailable,
  getStockStatus,
  normalizeStockRule,
  normalizeStockUnit,
  recordManualMovement,
  StockConflictError,
  StockValidationError,
} from '@/lib/stock';

export const dynamic = 'force-dynamic';

async function requireIndustrySession() {
  const user = await getSession();
  if (!user) return { ok: false as const, status: 401, error: 'Não autenticado' };
  if (user.role !== 'OWNER') {
    const access = await getOrgAccess(user.orgId);
    if (!access.ok) return { ok: false as const, status: 403, error: 'Acesso bloqueado' };
  }
  const org = await prisma.organization.findUnique({
    where: { id: user.orgId },
    select: { id: true, segment: true, stockRule: true },
  });
  if (!org || org.segment !== 'INDUSTRIA_DISTRIBUIDORA') {
    return {
      ok: false as const,
      status: 403,
      error: 'Controle de estoque disponível apenas para empresas de Indústria & Distribuidora.',
    };
  }
  return { ok: true as const, user, org };
}

// GET /api/stock — saldos por produto + alertas + últimas movimentações
export async function GET(req: NextRequest) {
  const auth = await requireIndustrySession();
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const productId = req.nextUrl.searchParams.get('productId') || undefined;
  const search = (req.nextUrl.searchParams.get('search') || '').trim().toLowerCase();
  const statusFilter = (req.nextUrl.searchParams.get('status') || '').toUpperCase();
  const movementType = (req.nextUrl.searchParams.get('movementType') || '').toUpperCase() || undefined;
  const dateFromRaw = req.nextUrl.searchParams.get('dateFrom') || '';
  const dateToRaw = req.nextUrl.searchParams.get('dateTo') || '';

  const movementWhere: Record<string, unknown> = { orgId: auth.org.id };
  if (productId) movementWhere.productId = productId;
  if (movementType) movementWhere.type = movementType;
  if (dateFromRaw || dateToRaw) {
    const createdAt: { gte?: Date; lte?: Date } = {};
    if (dateFromRaw) createdAt.gte = new Date(`${dateFromRaw}T00:00:00`);
    if (dateToRaw) createdAt.lte = new Date(`${dateToRaw}T23:59:59.999`);
    movementWhere.createdAt = createdAt;
  }

  const [products, movements, deficitOrders] = await Promise.all([
    prisma.product.findMany({
      where: { orgId: auth.org.id, active: true },
      orderBy: [{ sort: 'asc' }, { label: 'asc' }],
    }),
    prisma.stockMovement.findMany({
      where: movementWhere,
      orderBy: { createdAt: 'desc' },
      take: 100,
    }),
    prisma.policy.findMany({
      where: {
        orgId: auth.org.id,
        status: { not: 'CANCELADA' },
        stockAlert: { not: null },
      },
      select: { id: true, number: true, product: true, clientName: true, stockAlert: true },
      orderBy: { createdAt: 'desc' },
      take: 30,
    }),
  ]);

  const rows = products
    .map((p) => {
      const available = calcAvailable(p.physicalStock, p.reservedStock);
      const status = p.controlsStock ? getStockStatus(available, p.minStock) : 'OK';
      return {
        id: p.id,
        code: p.code,
        label: p.label,
        emoji: p.emoji,
        category: p.category,
        unit: p.unit,
        controlsStock: p.controlsStock,
        physicalStock: p.physicalStock,
        reservedStock: p.reservedStock,
        availableStock: available,
        minStock: p.minStock,
        status,
      };
    })
    .filter((r) => {
      if (search && !`${r.label} ${r.code} ${r.category}`.toLowerCase().includes(search)) return false;
      if (statusFilter && r.controlsStock && r.status !== statusFilter) return false;
      if (statusFilter && !r.controlsStock) return false;
      return true;
    });

  return NextResponse.json({
    stockRule: normalizeStockRule(auth.org.stockRule),
    canEdit: auth.user.role === 'ADMIN',
    products: rows,
    movements,
    deficitOrders,
  });
}

// POST /api/stock — entrada/saída manual, config de produto ou regra da empresa (somente ADMIN)
export async function POST(req: NextRequest) {
  const auth = await requireIndustrySession();
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });
  if (auth.user.role !== 'ADMIN') {
    return NextResponse.json({ error: 'Somente administradores podem movimentar ou configurar o estoque.' }, { status: 403 });
  }

  const body = await req.json().catch(() => ({}));
  const action = String(body.action || 'MOVE').toUpperCase();

  if (action === 'SET_RULE') {
    const stockRule = normalizeStockRule(body.stockRule);
    await prisma.organization.update({
      where: { id: auth.org.id },
      data: { stockRule },
    });
    return NextResponse.json({ ok: true, stockRule });
  }

  if (action === 'CONFIG_PRODUCT') {
    const productId = String(body.productId || '');
    const product = await prisma.product.findFirst({ where: { id: productId, orgId: auth.org.id } });
    if (!product) return NextResponse.json({ error: 'Produto não encontrado.' }, { status: 404 });

    const minStock = Math.max(0, Number(body.minStock) || 0);
    const unit = normalizeStockUnit(body.unit);
    const controlsStock = typeof body.controlsStock === 'boolean' ? body.controlsStock : product.controlsStock;

    const updated = await prisma.product.update({
      where: { id: product.id },
      data: { unit, minStock, controlsStock },
    });
    return NextResponse.json({ ok: true, product: updated });
  }

  // MOVE: ENTRADA ou SAIDA manual
  const type = String(body.type || '').toUpperCase();
  if (type !== 'ENTRADA' && type !== 'SAIDA') {
    return NextResponse.json({ error: 'Tipo de movimentação inválido. Use ENTRADA ou SAIDA.' }, { status: 400 });
  }

  try {
    const result = await prisma.$transaction((tx) =>
      recordManualMovement(tx, {
        orgId: auth.org.id,
        productId: String(body.productId || ''),
        type,
        quantity: Number(body.quantity),
        reason: body.reason || null,
        supplier: type === 'ENTRADA' ? (body.supplier || null) : null,
        note: body.note || null,
        userId: auth.user.id,
        userName: auth.user.name,
      }),
    );
    return NextResponse.json(result, { status: 201 });
  } catch (err) {
    if (err instanceof StockConflictError || err instanceof StockValidationError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    throw err;
  }
}
