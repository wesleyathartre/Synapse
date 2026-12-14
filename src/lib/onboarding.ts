// Onboarding de nova organização: semeia o catálogo inicial de acordo com o segmento.
// Idempotente — pode rodar novamente sem duplicar.
import { prisma } from '@/lib/prisma';
import { PRODUCTS, INSURERS, INDUSTRIA_PRODUCTS } from '@/lib/constants';
import { normalizeSegment, type SegmentCode } from '@/lib/segment';

export async function seedOrgCatalog(
  orgId: string,
  explicitSegment?: SegmentCode | string,
): Promise<{ products: number; insurers: number }> {
  let segment: SegmentCode;
  if (explicitSegment) {
    segment = normalizeSegment(explicitSegment);
  } else {
    const org = await prisma.organization.findUnique({
      where: { id: orgId },
      select: { segment: true },
    });
    segment = normalizeSegment(org?.segment);
  }

  if (segment === 'INDUSTRIA_DISTRIBUIDORA') {
    const productData = Object.entries(INDUSTRIA_PRODUCTS).map(([code, p], i) => ({
      orgId,
      code,
      label: p.label,
      color: p.color,
      emoji: p.emoji,
      category: p.category,
      custom: true,
      sort: i,
    }));

    const products = await prisma.product.createMany({ data: productData, skipDuplicates: true });
    return { products: products.count, insurers: 0 };
  }

  const productData = Object.entries(PRODUCTS).map(([code, p], i) => ({
    orgId,
    code,
    label: p.label,
    color: p.color,
    emoji: p.emoji,
    category: p.category,
    sort: i,
  }));

  const insurerData = INSURERS.map((name, i) => ({ orgId, name, sort: i }));

  const [products, insurers] = await Promise.all([
    prisma.product.createMany({ data: productData, skipDuplicates: true }),
    prisma.insurer.createMany({ data: insurerData, skipDuplicates: true }),
  ]);

  return { products: products.count, insurers: insurers.count };
}
