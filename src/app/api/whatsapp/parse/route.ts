import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { ownerScope } from '@/lib/scope';
import { rateLimit } from '@/lib/rate-limit';
import { normalizeSegment } from '@/lib/segment';
import { INDUSTRIA_PRODUCTS, PRODUCTS } from '@/lib/constants';
import { parseWhatsAppMessage, type CatalogItem } from '@/lib/whatsapp-parser';

export const dynamic = 'force-dynamic';
export const maxDuration = 20;

export async function POST(req: NextRequest) {
  const { user } = await ownerScope();
  if (!user) return NextResponse.json({ error: 'Não autenticado' }, { status: 401 });

  const rl = rateLimit(`wa-parse:${user.id}`, 30, 60 * 60 * 1000);
  if (!rl.ok) {
    return NextResponse.json(
      { error: 'Limite temporário de interpretações atingido. Você pode preencher os campos manualmente.' },
      { status: 429, headers: { 'Retry-After': String(rl.retryAfterSec) } },
    );
  }

  const body = await req.json().catch(() => ({} as Record<string, unknown>));
  const message = String(body.message || '').trim();
  const hintName = String(body.name || '').trim();
  const hintPhone = String(body.phone || '').trim();

  if (!message) {
    return NextResponse.json({ error: 'Cole a mensagem ou conversa do WhatsApp primeiro.' }, { status: 400 });
  }
  if (message.length > 4000) {
    return NextResponse.json({ error: 'Mensagem muito longa (máximo 4.000 caracteres).' }, { status: 400 });
  }

  const [org, dbProducts] = await Promise.all([
    prisma.organization.findUnique({ where: { id: user.orgId }, select: { segment: true } }),
    prisma.product.findMany({
      where: { orgId: user.orgId, active: true },
      select: { code: true, label: true, category: true },
      orderBy: [{ sort: 'asc' }, { label: 'asc' }],
    }),
  ]);

  const segment = normalizeSegment(org?.segment);
  const fallbackMap = segment === 'INDUSTRIA_DISTRIBUIDORA' ? INDUSTRIA_PRODUCTS : PRODUCTS;
  const catalog: CatalogItem[] =
    dbProducts.length > 0
      ? dbProducts.map((p) => ({ code: p.code, label: p.label, description: p.category }))
      : Object.entries(fallbackMap).map(([code, v]) => ({ code, label: v.label, description: v.category }));

  const defaultProductCode =
    catalog[0]?.code || (segment === 'INDUSTRIA_DISTRIBUIDORA' ? 'FABRICACAO_PROPRIA' : 'AUTO');

  const result = await parseWhatsAppMessage({
    rawText: message,
    hintName,
    hintPhone,
    segment,
    catalog,
    defaultProductCode,
  });

  return NextResponse.json(result);
}
