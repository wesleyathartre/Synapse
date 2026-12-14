import assert from 'node:assert/strict';
import {
  calcAvailable,
  getStockStatus,
  recordManualMovement,
  reserveForOrder,
  releaseOrderReservation,
  StockConflictError,
} from '../src/lib/stock';

function createMockTx(initialProducts: any[]) {
  const products = initialProducts.map((p) => ({ ...p }));
  const movements: any[] = [];
  const tx: any = {
    product: {
      findFirst: async ({ where }: any) =>
        products.find((p) => p.id === where.id && p.orgId === where.orgId) || null,
      findUnique: async ({ where }: any) => {
        if (where.orgId_code) {
          return products.find((p) => p.orgId === where.orgId_code.orgId && p.code === where.orgId_code.code) || null;
        }
        return products.find((p) => p.id === where.id) || null;
      },
      update: async ({ where, data }: any) => {
        const idx = products.findIndex((p) => p.id === where.id);
        products[idx] = { ...products[idx], ...data };
        return products[idx];
      },
    },
    stockMovement: {
      create: async ({ data }: any) => {
        const row = { id: `mov-${movements.length + 1}`, ...data };
        movements.push(row);
        return row;
      },
    },
  };
  return { tx, products, movements };
}

async function run() {
  // 1. Entrada e saída manual + bloqueio negativo
  const { tx, products, movements } = createMockTx([
    { id: 'p1', orgId: 'org-wc', code: 'CX40', label: 'Caixa 40x30', unit: 'cx', controlsStock: true, physicalStock: 0, reservedStock: 0, minStock: 20 },
    { id: 'p2', orgId: 'org-wc', code: 'SERV', label: 'Serviço livre', unit: 'un', controlsStock: false, physicalStock: 0, reservedStock: 0, minStock: 0 },
  ]);

  await recordManualMovement(tx, { orgId: 'org-wc', productId: 'p1', type: 'ENTRADA', quantity: 100, reason: 'compra' });
  assert.equal(products[0].physicalStock, 100);
  assert.equal(calcAvailable(products[0].physicalStock, products[0].reservedStock), 100);
  assert.equal(getStockStatus(100, 20), 'OK');

  await assert.rejects(
    () => recordManualMovement(tx, { orgId: 'org-wc', productId: 'p1', type: 'SAIDA', quantity: 150, reason: 'perda' }),
    StockConflictError,
  );
  assert.equal(products[0].physicalStock, 100, 'saldo físico não pode ficar negativo');

  // 2. Reserva ao fechar pedido (30 de 100 -> disponível 70)
  const res1 = await reserveForOrder(tx, {
    orgId: 'org-wc',
    segment: 'INDUSTRIA_DISTRIBUIDORA',
    stockRule: 'AVISAR',
    productCode: 'CX40',
    quantity: 30,
    policyId: 'pol-1',
    policyNumber: 'PED-1',
  });
  assert.equal(res1.reservedQty, 30);
  assert.equal(res1.alert, null);
  assert.equal(products[0].physicalStock, 100);
  assert.equal(products[0].reservedStock, 30);
  assert.equal(calcAvailable(products[0].physicalStock, products[0].reservedStock), 70);

  // 3. Cancelamento libera reserva (volta para 100 disponível)
  const rel = await releaseOrderReservation(tx, {
    orgId: 'org-wc',
    policyId: 'pol-1',
    policyNumber: 'PED-1',
    productCode: 'CX40',
    reservedQty: 30,
    reason: 'cancelamento',
  });
  assert.equal(rel, 30);
  assert.equal(calcAvailable(products[0].physicalStock, products[0].reservedStock), 100);

  // 4. Sem estoque: modo AVISAR vs modo BLOQUEAR
  const resWarn = await reserveForOrder(tx, {
    orgId: 'org-wc',
    segment: 'INDUSTRIA_DISTRIBUIDORA',
    stockRule: 'AVISAR',
    productCode: 'CX40',
    quantity: 120,
    policyId: 'pol-2',
    policyNumber: 'PED-2',
  });
  assert.equal(resWarn.reservedQty, 120);
  assert.ok(resWarn.alert?.includes('faltam 20 cx'));

  await assert.rejects(
    () =>
      reserveForOrder(tx, {
        orgId: 'org-wc',
        segment: 'INDUSTRIA_DISTRIBUIDORA',
        stockRule: 'BLOQUEAR',
        productCode: 'CX40',
        quantity: 10,
        policyId: 'pol-3',
        policyNumber: 'PED-3',
      }),
    StockConflictError,
  );

  // 5. Seguros e produto sem controle não reservam nada
  const seg = await reserveForOrder(tx, {
    orgId: 'org-seg',
    segment: 'SEGUROS',
    stockRule: 'BLOQUEAR',
    productCode: 'CX40',
    quantity: 50,
    policyId: 'pol-s',
    policyNumber: 'AP-1',
  });
  assert.equal(seg.reservedQty, 0);

  const free = await reserveForOrder(tx, {
    orgId: 'org-wc',
    segment: 'INDUSTRIA_DISTRIBUIDORA',
    stockRule: 'BLOQUEAR',
    productCode: 'SERV',
    quantity: 50,
    policyId: 'pol-f',
    policyNumber: 'PED-4',
  });
  assert.equal(free.reservedQty, 0);
  assert.ok(movements.length >= 4);

  console.log('TEST_STOCK_BLOCK1_OK');
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
