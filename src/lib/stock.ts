import { Prisma } from '@prisma/client';

export type StockStatus = 'OK' | 'BAIXO' | 'ZERADO';
export type StockRule = 'AVISAR' | 'BLOQUEAR';
export type StockUnit = 'un' | 'cx' | 'kg' | 'm';

export const VALID_STOCK_UNITS: StockUnit[] = ['un', 'cx', 'kg', 'm'];

export const STOCK_MOVEMENT_LABELS: Record<string, string> = {
  ENTRADA: 'Entrada',
  SAIDA: 'Saída manual',
  RESERVA: 'Reserva de pedido',
  LIBERACAO: 'Liberação de reserva',
  BAIXA_ENTREGA: 'Baixa na entrega',
  AJUSTE: 'Ajuste',
};

export function normalizeStockUnit(raw?: string | null): StockUnit {
  const u = String(raw || 'un').trim().toLowerCase() as StockUnit;
  return VALID_STOCK_UNITS.includes(u) ? u : 'un';
}

export function normalizeStockRule(raw?: string | null): StockRule {
  return String(raw || '').toUpperCase() === 'BLOQUEAR' ? 'BLOQUEAR' : 'AVISAR';
}

export function calcAvailable(physical: number, reserved: number): number {
  return Math.round((physical - reserved) * 1000) / 1000;
}

export function getStockStatus(available: number, minStock: number): StockStatus {
  if (available <= 0) return 'ZERADO';
  if (minStock > 0 && available <= minStock) return 'BAIXO';
  return 'OK';
}

export class StockConflictError extends Error {
  status = 409;
  constructor(message: string) {
    super(message);
    this.name = 'StockConflictError';
  }
}

export class StockValidationError extends Error {
  status = 400;
  constructor(message: string) {
    super(message);
    this.name = 'StockValidationError';
  }
}

type TxClient = Prisma.TransactionClient;

export async function recordManualMovement(
  tx: TxClient,
  input: {
    orgId: string;
    productId: string;
    type: 'ENTRADA' | 'SAIDA' | 'AJUSTE';
    quantity: number;
    reason?: string | null;
    supplier?: string | null;
    note?: string | null;
    userId?: string | null;
    userName?: string | null;
  },
) {
  const qty = Number(input.quantity);
  if (!Number.isFinite(qty) || qty <= 0) {
    throw new StockValidationError('Informe uma quantidade maior que zero.');
  }

  const product = await tx.product.findFirst({
    where: { id: input.productId, orgId: input.orgId },
  });
  if (!product) {
    throw new StockValidationError('Produto não encontrado.');
  }
  if (!product.controlsStock) {
    throw new StockValidationError(`O produto "${product.label}" não controla estoque.`);
  }

  const physicalBefore = product.physicalStock;
  const reservedBefore = product.reservedStock;
  const availableBefore = calcAvailable(physicalBefore, reservedBefore);

  let physicalAfter = physicalBefore;
  if (input.type === 'ENTRADA') {
    physicalAfter = Math.round((physicalBefore + qty) * 1000) / 1000;
  } else if (input.type === 'SAIDA') {
    if (physicalBefore - qty < 0) {
      throw new StockConflictError(
        `Saldo físico insuficiente para "${product.label}": físico atual ${physicalBefore} ${product.unit}, saída solicitada ${qty} ${product.unit}.`,
      );
    }
    physicalAfter = Math.round((physicalBefore - qty) * 1000) / 1000;
  } else {
    throw new StockValidationError('Tipo de movimentação inválido.');
  }

  const availableAfter = calcAvailable(physicalAfter, reservedBefore);

  const updated = await tx.product.update({
    where: { id: product.id },
    data: { physicalStock: physicalAfter },
  });

  const movement = await tx.stockMovement.create({
    data: {
      orgId: input.orgId,
      productId: product.id,
      productCode: product.code,
      productLabel: product.label,
      type: input.type,
      quantity: qty,
      physicalBefore,
      physicalAfter,
      reservedBefore,
      reservedAfter: reservedBefore,
      availableBefore,
      availableAfter,
      reason: input.reason ? String(input.reason).trim().slice(0, 100) : null,
      supplier: input.supplier ? String(input.supplier).trim().slice(0, 120) : null,
      note: input.note ? String(input.note).trim().slice(0, 500) : null,
      userId: input.userId ?? null,
      userName: input.userName ?? null,
    },
  });

  return { product: updated, movement };
}

/**
 * Reserva estoque ao fechar/criar pedido de indústria.
 * Se produto não existir no catálogo ou não controlar estoque, não reserva e não bloqueia.
 */
export async function reserveForOrder(
  tx: TxClient,
  input: {
    orgId: string;
    segment: string;
    stockRule: string;
    productCode: string;
    quantity: number | null | undefined;
    policyId: string;
    policyNumber: string;
    userId?: string | null;
    userName?: string | null;
  },
): Promise<{ reservedQty: number; alert: string | null }> {
  if (input.segment !== 'INDUSTRIA_DISTRIBUIDORA') {
    return { reservedQty: 0, alert: null };
  }
  const qty = Number(input.quantity || 0);
  if (!Number.isFinite(qty) || qty <= 0) {
    return { reservedQty: 0, alert: null };
  }

  const product = await tx.product.findUnique({
    where: { orgId_code: { orgId: input.orgId, code: input.productCode } },
  });
  if (!product || !product.controlsStock) {
    return { reservedQty: 0, alert: null };
  }

  const physicalBefore = product.physicalStock;
  const reservedBefore = product.reservedStock;
  const availableBefore = calcAvailable(physicalBefore, reservedBefore);
  const rule = normalizeStockRule(input.stockRule);

  let alert: string | null = null;
  if (qty > availableBefore) {
    const missing = Math.round((qty - Math.max(0, availableBefore)) * 1000) / 1000;
    if (rule === 'BLOQUEAR') {
      throw new StockConflictError(
        `Estoque insuficiente para "${product.label}": disponível ${Math.max(0, availableBefore)} ${product.unit}, solicitado ${qty} ${product.unit} (faltam ${missing} ${product.unit}).`,
      );
    }
    alert = `Vendido sem saldo: faltam ${missing} ${product.unit}`;
  }

  const reservedAfter = Math.round((reservedBefore + qty) * 1000) / 1000;
  const availableAfter = calcAvailable(physicalBefore, reservedAfter);

  await tx.product.update({
    where: { id: product.id },
    data: { reservedStock: reservedAfter },
  });

  await tx.stockMovement.create({
    data: {
      orgId: input.orgId,
      productId: product.id,
      productCode: product.code,
      productLabel: product.label,
      type: 'RESERVA',
      quantity: qty,
      physicalBefore,
      physicalAfter: physicalBefore,
      reservedBefore,
      reservedAfter,
      availableBefore,
      availableAfter,
      reason: 'pedido',
      note: alert,
      policyId: input.policyId,
      policyNumber: input.policyNumber,
      userId: input.userId ?? null,
      userName: input.userName ?? null,
    },
  });

  return { reservedQty: qty, alert };
}

/** Libera a reserva pendente de um pedido (cancelamento ou exclusão). */
export async function releaseOrderReservation(
  tx: TxClient,
  input: {
    orgId: string;
    policyId: string;
    policyNumber: string;
    productCode: string;
    reservedQty: number;
    reason: 'cancelamento' | 'exclusao' | 'edicao';
    qtyToRelease?: number;
    userId?: string | null;
    userName?: string | null;
  },
): Promise<number> {
  const target = input.qtyToRelease !== undefined ? Number(input.qtyToRelease) : Number(input.reservedQty);
  const qty = Math.min(Number(input.reservedQty || 0), Math.max(0, target));
  if (!Number.isFinite(qty) || qty <= 0) return 0;

  const product = await tx.product.findUnique({
    where: { orgId_code: { orgId: input.orgId, code: input.productCode } },
  });
  if (!product) return 0;

  const physicalBefore = product.physicalStock;
  const reservedBefore = product.reservedStock;
  const availableBefore = calcAvailable(physicalBefore, reservedBefore);
  const reservedAfter = Math.max(0, Math.round((reservedBefore - qty) * 1000) / 1000);
  const availableAfter = calcAvailable(physicalBefore, reservedAfter);

  await tx.product.update({
    where: { id: product.id },
    data: { reservedStock: reservedAfter },
  });

  await tx.stockMovement.create({
    data: {
      orgId: input.orgId,
      productId: product.id,
      productCode: product.code,
      productLabel: product.label,
      type: 'LIBERACAO',
      quantity: qty,
      physicalBefore,
      physicalAfter: physicalBefore,
      reservedBefore,
      reservedAfter,
      availableBefore,
      availableAfter,
      reason: input.reason,
      policyId: input.policyId,
      policyNumber: input.policyNumber,
      userId: input.userId ?? null,
      userName: input.userName ?? null,
    },
  });

  return qty;
}

/**
 * Baixa ou libera estoque a partir de evento de entrega vindo do TRE.
 * - ENTREGUE: baixa o restante do pedido no físico e zera a reserva.
 * - ENTREGA_PARCIAL: baixa só o entregue; restante permanece reservado até nova entrega ou cancelamento.
 * - CANCELADA: não baixa físico; libera reserva pendente.
 * - OCORRENCIA: não baixa físico e mantém reserva para reagendamento.
 */
export async function applyDeliveryStockWebhook(
  tx: TxClient,
  input: {
    policyId: string;
    status: string;
    partialDelivered?: number | null;
    reason?: string | null;
  },
): Promise<{ deducted: number; released: number }> {
  const policy = await tx.policy.findUnique({
    where: { id: input.policyId },
    select: {
      id: true,
      orgId: true,
      number: true,
      product: true,
      quantity: true,
      stockReservedQty: true,
      stockDeductedQty: true,
    },
  });
  if (!policy || !policy.product) return { deducted: 0, released: 0 };

  const product = await tx.product.findUnique({
    where: { orgId_code: { orgId: policy.orgId, code: policy.product } },
  });
  if (!product || !product.controlsStock) return { deducted: 0, released: 0 };

  const totalQty = Number(policy.quantity || 0);
  const reservedOnPolicy = Math.max(0, Number(policy.stockReservedQty || 0));
  const alreadyDeducted = Math.max(0, Number(policy.stockDeductedQty || 0));
  const expectedTotal = totalQty > 0 ? totalQty : reservedOnPolicy + alreadyDeducted;
  const remainingToDeduct = Math.max(0, Math.round((expectedTotal - alreadyDeducted) * 1000) / 1000);

  const physicalBefore = product.physicalStock;
  const reservedBefore = product.reservedStock;
  const availableBefore = calcAvailable(physicalBefore, reservedBefore);

  if (input.status === 'ENTREGUE') {
    if (remainingToDeduct <= 0 && reservedOnPolicy <= 0) {
      return { deducted: 0, released: 0 };
    }
    const physicalAfter = Math.max(0, Math.round((physicalBefore - remainingToDeduct) * 1000) / 1000);
    const reservedAfter = Math.max(0, Math.round((reservedBefore - reservedOnPolicy) * 1000) / 1000);
    const availableAfter = calcAvailable(physicalAfter, reservedAfter);

    await tx.product.update({
      where: { id: product.id },
      data: { physicalStock: physicalAfter, reservedStock: reservedAfter },
    });

    await tx.policy.update({
      where: { id: policy.id },
      data: {
        stockDeductedQty: Math.round((alreadyDeducted + remainingToDeduct) * 1000) / 1000,
        stockReservedQty: 0,
        stockAlert: null,
      },
    });

    if (remainingToDeduct > 0) {
      await tx.stockMovement.create({
        data: {
          orgId: policy.orgId,
          productId: product.id,
          productCode: product.code,
          productLabel: product.label,
          type: 'BAIXA_ENTREGA',
          quantity: remainingToDeduct,
          physicalBefore,
          physicalAfter,
          reservedBefore,
          reservedAfter,
          availableBefore,
          availableAfter,
          reason: 'entrega',
          note: 'Entrega confirmada pelo TRE',
          policyId: policy.id,
          policyNumber: policy.number,
        },
      });
    }
    return { deducted: remainingToDeduct, released: reservedOnPolicy };
  }

  if (input.status === 'ENTREGA_PARCIAL') {
    const reqPartial = Number(input.partialDelivered || 0);
    const deductQty = Math.min(remainingToDeduct, Math.max(0, Number.isFinite(reqPartial) ? reqPartial : 0));
    if (deductQty <= 0) return { deducted: 0, released: 0 };

    const releaseFromReserve = Math.min(reservedOnPolicy, deductQty);
    const physicalAfter = Math.max(0, Math.round((physicalBefore - deductQty) * 1000) / 1000);
    const reservedAfter = Math.max(0, Math.round((reservedBefore - releaseFromReserve) * 1000) / 1000);
    const availableAfter = calcAvailable(physicalAfter, reservedAfter);

    await tx.product.update({
      where: { id: product.id },
      data: { physicalStock: physicalAfter, reservedStock: reservedAfter },
    });

    await tx.policy.update({
      where: { id: policy.id },
      data: {
        stockDeductedQty: Math.round((alreadyDeducted + deductQty) * 1000) / 1000,
        stockReservedQty: Math.max(0, Math.round((reservedOnPolicy - releaseFromReserve) * 1000) / 1000),
      },
    });

    await tx.stockMovement.create({
      data: {
        orgId: policy.orgId,
        productId: product.id,
        productCode: product.code,
        productLabel: product.label,
        type: 'BAIXA_ENTREGA',
        quantity: deductQty,
        physicalBefore,
        physicalAfter,
        reservedBefore,
        reservedAfter,
        availableBefore,
        availableAfter,
        reason: 'entrega_parcial',
        note: input.reason
          ? `${input.reason} (restante mantido reservado)`
          : 'Entrega parcial (restante mantido reservado)',
        policyId: policy.id,
        policyNumber: policy.number,
      },
    });
    return { deducted: deductQty, released: releaseFromReserve };
  }

  if (input.status === 'CANCELADA') {
    if (reservedOnPolicy <= 0) return { deducted: 0, released: 0 };
    const reservedAfter = Math.max(0, Math.round((reservedBefore - reservedOnPolicy) * 1000) / 1000);
    const availableAfter = calcAvailable(physicalBefore, reservedAfter);

    await tx.product.update({
      where: { id: product.id },
      data: { reservedStock: reservedAfter },
    });

    await tx.policy.update({
      where: { id: policy.id },
      data: { stockReservedQty: 0, stockAlert: null },
    });

    await tx.stockMovement.create({
      data: {
        orgId: policy.orgId,
        productId: product.id,
        productCode: product.code,
        productLabel: product.label,
        type: 'LIBERACAO',
        quantity: reservedOnPolicy,
        physicalBefore,
        physicalAfter: physicalBefore,
        reservedBefore,
        reservedAfter,
        availableBefore,
        availableAfter,
        reason: 'cancelamento_entrega',
        note: input.reason || 'Entrega cancelada no TRE',
        policyId: policy.id,
        policyNumber: policy.number,
      },
    });
    return { deducted: 0, released: reservedOnPolicy };
  }

  return { deducted: 0, released: 0 };
}
