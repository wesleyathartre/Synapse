import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getSession } from '@/lib/auth';
import { normalizeStockUnit } from '@/lib/stock';

// PATCH — atualiza/ativa/desativa um produto (somente ADMIN)
export async function PATCH(req: NextRequest, { params }: { params: { code: string } }) {
  const user = await getSession();
  if (!user) return NextResponse.json({ error: 'Não autenticado' }, { status: 401 });
  if (user.role !== 'ADMIN') return NextResponse.json({ error: 'Sem permissão' }, { status: 403 });

  const existing = await prisma.product.findUnique({ where: { orgId_code: { orgId: user.orgId, code: params.code } } });
  if (!existing) return NextResponse.json({ error: 'Produto não encontrado' }, { status: 404 });

  const body = await req.json().catch(() => ({}));
  const data: Record<string, unknown> = {};
  if (typeof body.active === 'boolean') data.active = body.active;
  if (typeof body.label === 'string' && body.label.trim()) data.label = body.label.trim();
  if (typeof body.category === 'string' && body.category.trim()) data.category = body.category.trim();
  if (typeof body.color === 'string') data.color = body.color;
  if (typeof body.emoji === 'string') data.emoji = body.emoji;
  if (typeof body.sort === 'number') data.sort = body.sort;
  if (typeof body.unit === 'string') data.unit = normalizeStockUnit(body.unit);
  if (typeof body.controlsStock === 'boolean') data.controlsStock = body.controlsStock;
  if (body.minStock != null) data.minStock = Math.max(0, Number(body.minStock) || 0);

  const product = await prisma.product.update({ where: { orgId_code: { orgId: user.orgId, code: params.code } }, data });
  return NextResponse.json({ product });
}

// DELETE — remove um produto personalizado (somente ADMIN, e apenas custom)
export async function DELETE(_req: NextRequest, { params }: { params: { code: string } }) {
  const user = await getSession();
  if (!user) return NextResponse.json({ error: 'Não autenticado' }, { status: 401 });
  if (user.role !== 'ADMIN') return NextResponse.json({ error: 'Sem permissão' }, { status: 403 });

  const existing = await prisma.product.findUnique({ where: { orgId_code: { orgId: user.orgId, code: params.code } } });
  if (!existing) return NextResponse.json({ error: 'Produto não encontrado' }, { status: 404 });
  if (!existing.custom) {
    return NextResponse.json(
      { error: 'Produtos padrão não podem ser excluídos. Você pode desativá-los.' },
      { status: 400 },
    );
  }

  const [policyCount, dealCount, moveCount] = await Promise.all([
    prisma.policy.count({ where: { orgId: user.orgId, product: existing.code } }),
    prisma.deal.count({ where: { orgId: user.orgId, product: existing.code } }),
    prisma.stockMovement.count({ where: { orgId: user.orgId, productId: existing.id } }),
  ]);

  if (policyCount > 0 || dealCount > 0 || moveCount > 0) {
    return NextResponse.json(
      {
        error: `Este produto possui vínculos (${policyCount} pedido(s), ${dealCount} oportunidade(s), ${moveCount} movimentação(ões) de estoque) e não pode ser excluído. Desative-o no botão ao lado.`,
      },
      { status: 409 },
    );
  }

  await prisma.product.delete({ where: { orgId_code: { orgId: user.orgId, code: params.code } } });
  return NextResponse.json({ ok: true });
}
