import assert from 'node:assert/strict';
import { prisma } from '../src/lib/prisma';
import { reserveForOrder, applyDeliveryStockWebhook } from '../src/lib/stock';

async function main() {
  await prisma.organization.deleteMany({ where: { name: 'TESTE ESTOQUE BLOCO4 - apagar' } });
  const org = await prisma.organization.create({
    data: { name: 'TESTE ESTOQUE BLOCO4 - apagar', slug: `teste-b4-${Date.now()}`, segment: 'INDUSTRIA_DISTRIBUIDORA', stockRule: 'AVISAR' },
  });

  try {
    const user = await prisma.user.create({
      data: {
        orgId: org.id,
        name: 'Teste B4',
        email: `teste-b4-${Date.now()}@example.com`,
        password: 'x',
        role: 'ADMIN',
      },
    });
    const client = await prisma.client.create({
      data: { orgId: org.id, ownerId: user.id, name: 'Cliente Teste Bloco 4', phone: '11999990000' },
    });

    const prod = await prisma.product.create({
      data: {
        orgId: org.id,
        code: 'CAIXA_B4',
        label: 'Caixa B4',
        unit: 'un',
        controlsStock: true,
        physicalStock: 100,
        reservedStock: 0,
        minStock: 10,
      },
    });

    const policy1 = await prisma.policy.create({
      data: {
        orgId: org.id,
        owner: { connect: { id: user.id } },
        client: { connect: { id: client.id } },
        clientName: client.name,
        number: 'PED-B4-001',
        insurer: 'DIRETO',
        product: prod.code,
        quantity: 30,
        status: 'ATIVA',
        startDate: new Date(),
        endDate: new Date(),
        premium: 100,
        commission: 0,
      },
    });

    // Reserva 30
    await prisma.$transaction(async (tx) => {
      const res = await reserveForOrder(tx, {
        orgId: org.id,
        segment: 'INDUSTRIA_DISTRIBUIDORA',
        stockRule: 'AVISAR',
        productCode: prod.code,
        quantity: 30,
        policyId: policy1.id,
        policyNumber: policy1.number,
      });
      await tx.policy.update({ where: { id: policy1.id }, data: { stockReservedQty: res.reservedQty } });
    });

    // Entrega parcial de 10 (restam 20 reservados, fisico 90)
    await prisma.$transaction(async (tx) => {
      await applyDeliveryStockWebhook(tx, {
        policyId: policy1.id,
        status: 'ENTREGA_PARCIAL',
        partialDelivered: 10,
        reason: 'Cliente recebeu 10',
      });
    });
    let p = await prisma.product.findUniqueOrThrow({ where: { id: prod.id } });
    assert.equal(p.physicalStock, 90);
    assert.equal(p.reservedStock, 20);

    // Ocorrência não baixa nem libera reserva
    await prisma.$transaction(async (tx) => {
      await applyDeliveryStockWebhook(tx, {
        policyId: policy1.id,
        status: 'OCORRENCIA',
        reason: 'Cliente ausente',
      });
    });
    p = await prisma.product.findUniqueOrThrow({ where: { id: prod.id } });
    assert.equal(p.physicalStock, 90);
    assert.equal(p.reservedStock, 20);

    // Entregue final baixa os 20 restantes e zera reserva (fisico 70, reservado 0)
    await prisma.$transaction(async (tx) => {
      await applyDeliveryStockWebhook(tx, { policyId: policy1.id, status: 'ENTREGUE' });
    });
    p = await prisma.product.findUniqueOrThrow({ where: { id: prod.id } });
    assert.equal(p.physicalStock, 70);
    assert.equal(p.reservedStock, 0);

    // Idempotência: chamar ENTREGUE de novo não baixa de novo
    await prisma.$transaction(async (tx) => {
      await applyDeliveryStockWebhook(tx, { policyId: policy1.id, status: 'ENTREGUE' });
    });
    p = await prisma.product.findUniqueOrThrow({ where: { id: prod.id } });
    assert.equal(p.physicalStock, 70);
    assert.equal(p.reservedStock, 0);

    // Segundo pedido de 15 cancelado libera reserva sem baixar fisico
    const policy2 = await prisma.policy.create({
      data: {
        orgId: org.id,
        owner: { connect: { id: user.id } },
        client: { connect: { id: client.id } },
        clientName: client.name,
        number: 'PED-B4-002',
        insurer: 'DIRETO',
        product: prod.code,
        quantity: 15,
        status: 'ATIVA',
        startDate: new Date(),
        endDate: new Date(),
        premium: 50,
        commission: 0,
      },
    });
    await prisma.$transaction(async (tx) => {
      const res = await reserveForOrder(tx, {
        orgId: org.id,
        segment: 'INDUSTRIA_DISTRIBUIDORA',
        stockRule: 'AVISAR',
        productCode: prod.code,
        quantity: 15,
        policyId: policy2.id,
        policyNumber: policy2.number,
      });
      await tx.policy.update({ where: { id: policy2.id }, data: { stockReservedQty: res.reservedQty } });
    });
    await prisma.$transaction(async (tx) => {
      await applyDeliveryStockWebhook(tx, { policyId: policy2.id, status: 'CANCELADA' });
    });
    p = await prisma.product.findUniqueOrThrow({ where: { id: prod.id } });
    assert.equal(p.physicalStock, 70);
    assert.equal(p.reservedStock, 0);

    console.log('TEST_STOCK_BLOCK4_OK');
  } finally {
    await prisma.stockMovement.deleteMany({ where: { orgId: org.id } });
    await prisma.policy.deleteMany({ where: { orgId: org.id } });
    await prisma.product.deleteMany({ where: { orgId: org.id } });
    await prisma.client.deleteMany({ where: { orgId: org.id } });
    await prisma.user.deleteMany({ where: { orgId: org.id } });
    await prisma.organization.delete({ where: { id: org.id } });
    await prisma.$disconnect();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
