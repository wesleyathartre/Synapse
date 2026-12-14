import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getSession } from '@/lib/auth';
import { getOrgAccess } from '@/lib/org-access';
import { calcAvailable, normalizeStockUnit } from '@/lib/stock';

export const dynamic = 'force-dynamic';

interface ParsedCsvRow {
  line: number;
  productInput: string;
  quantity: number;
  minStock: number;
  unit: 'un' | 'cx' | 'kg' | 'm';
  matchedProductId: string | null;
  matchedProductCode: string | null;
  matchedProductLabel: string | null;
  isNew: boolean;
  error: string | null;
}

function splitCsvLine(line: string, sep: string): string[] {
  return line.split(sep).map((cell) => cell.trim().replace(/^"|"$/g, ''));
}

function makeCode(label: string): string {
  const base = label
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 32);
  return base || `PROD_${Date.now()}`;
}

export async function POST(req: NextRequest) {
  const user = await getSession();
  if (!user) return NextResponse.json({ error: 'Não autenticado' }, { status: 401 });
  if (user.role !== 'OWNER') {
    const access = await getOrgAccess(user.orgId);
    if (!access.ok) return NextResponse.json({ error: 'Acesso bloqueado' }, { status: 403 });
  }
  if (user.role !== 'ADMIN') {
    return NextResponse.json({ error: 'Somente administradores podem importar saldo inicial.' }, { status: 403 });
  }

  const org = await prisma.organization.findUnique({
    where: { id: user.orgId },
    select: { id: true, segment: true },
  });
  if (!org || org.segment !== 'INDUSTRIA_DISTRIBUIDORA') {
    return NextResponse.json({ error: 'Importação disponível apenas para Indústria & Distribuidora.' }, { status: 403 });
  }

  const body = await req.json().catch(() => ({}));
  const csvText = String(body.csvText || '').trim();
  const mode = String(body.mode || 'preview').toLowerCase() === 'commit' ? 'commit' : 'preview';
  const createMissing = Boolean(body.createMissing);

  if (!csvText) {
    return NextResponse.json({ error: 'Cole ou selecione um arquivo CSV.' }, { status: 400 });
  }

  const lines = csvText.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (lines.length === 0) {
    return NextResponse.json({ error: 'CSV vazio.' }, { status: 400 });
  }

  const sep = lines[0].includes(';') ? ';' : ',';
  const firstCols = splitCsvLine(lines[0], sep).map((c) => c.toLowerCase());
  const hasHeader = firstCols[0]?.includes('produto') || firstCols[1]?.includes('quant');
  const dataLines = hasHeader ? lines.slice(1) : lines;

  if (dataLines.length === 0) {
    return NextResponse.json({ error: 'Nenhuma linha de dados encontrada após o cabeçalho.' }, { status: 400 });
  }

  const existing = await prisma.product.findMany({
    where: { orgId: org.id, active: true },
  });

  const rows: ParsedCsvRow[] = dataLines.map((raw, idx) => {
    const lineNum = idx + (hasHeader ? 2 : 1);
    const cols = splitCsvLine(raw, sep);
    const productInput = (cols[0] || '').trim();
    const qtyRaw = (cols[1] || '').replace(',', '.');
    const minRaw = (cols[2] || '0').replace(',', '.');
    const unitRaw = (cols[3] || 'un').trim().toLowerCase();

    const qty = Number(qtyRaw);
    const minStock = Number(minRaw);
    const unit = normalizeStockUnit(unitRaw);

    let error: string | null = null;
    if (!productInput) {
      error = 'Nome ou código do produto vazio.';
    } else if (!Number.isFinite(qty) || qty < 0) {
      error = 'Quantidade inválida (use número maior ou igual a zero).';
    } else if (!Number.isFinite(minStock) || minStock < 0) {
      error = 'Estoque mínimo inválido.';
    } else if (cols[3] && !['un', 'cx', 'kg', 'm'].includes(unitRaw)) {
      error = `Unidade inválida "${cols[3]}" (use un, cx, kg ou m).`;
    }

    const needle = productInput.toLowerCase();
    const found = existing.find(
      (p) => p.code.toLowerCase() === needle || p.label.toLowerCase() === needle,
    );

    if (!error && !found && !createMissing) {
      error = 'Produto não cadastrado (marque "Criar produtos novos" ou cadastre antes).';
    }

    return {
      line: lineNum,
      productInput,
      quantity: Number.isFinite(qty) ? qty : 0,
      minStock: Number.isFinite(minStock) ? minStock : 0,
      unit,
      matchedProductId: found?.id || null,
      matchedProductCode: found?.code || null,
      matchedProductLabel: found?.label || null,
      isNew: !found,
      error,
    };
  });

  const errorCount = rows.filter((r) => r.error).length;
  const validCount = rows.length - errorCount;

  if (mode === 'preview') {
    return NextResponse.json({ ok: true, rows, validCount, errorCount });
  }

  if (errorCount > 0) {
    return NextResponse.json(
      { error: `Existem ${errorCount} linha(s) com erro. Nada foi importado.`, rows, validCount, errorCount },
      { status: 400 },
    );
  }

  const imported = await prisma.$transaction(async (tx) => {
    let count = 0;
    for (const r of rows) {
      let product = r.matchedProductId
        ? await tx.product.findUnique({ where: { id: r.matchedProductId } })
        : null;

      if (!product) {
        const baseCode = makeCode(r.productInput);
        const dupCode = await tx.product.findUnique({
          where: { orgId_code: { orgId: org.id, code: baseCode } },
        });
        const code = dupCode ? `${baseCode}_${r.line}` : baseCode;
        product = await tx.product.create({
          data: {
            orgId: org.id,
            code,
            label: r.productInput,
            category: 'Produto',
            emoji: '📦',
            color: '#2563eb',
            active: true,
            custom: true,
            unit: r.unit,
            controlsStock: true,
            physicalStock: 0,
            reservedStock: 0,
            minStock: r.minStock,
          },
        });
      }

      const physicalBefore = product.physicalStock;
      const reservedBefore = product.reservedStock;
      const availableBefore = calcAvailable(physicalBefore, reservedBefore);
      const physicalAfter = Math.round(r.quantity * 1000) / 1000;
      const availableAfter = calcAvailable(physicalAfter, reservedBefore);
      const diff = Math.round((physicalAfter - physicalBefore) * 1000) / 1000;

      await tx.product.update({
        where: { id: product.id },
        data: {
          physicalStock: physicalAfter,
          minStock: r.minStock,
          unit: r.unit,
          controlsStock: true,
        },
      });

      await tx.stockMovement.create({
        data: {
          orgId: org.id,
          productId: product.id,
          productCode: product.code,
          productLabel: product.label,
          type: 'AJUSTE',
          quantity: Math.abs(diff) || physicalAfter,
          physicalBefore,
          physicalAfter,
          reservedBefore,
          reservedAfter: reservedBefore,
          availableBefore,
          availableAfter,
          reason: 'saldo_inicial_csv',
          note: `Importação CSV (linha ${r.line})`,
          userId: user.id,
          userName: user.name,
        },
      });

      count += 1;
    }
    return count;
  });

  return NextResponse.json({ ok: true, imported });
}
