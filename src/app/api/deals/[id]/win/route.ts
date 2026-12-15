import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { ownerScope } from '@/lib/scope';
import { parseDueDate, addMonthsSafeUTC, todayBrazilYMD } from '@/lib/domain-rules';
import { toMoney } from '@/lib/validation';
import { sendDeliveryToTre } from '@/lib/tre';
import { reserveForOrder, StockConflictError } from '@/lib/stock';

function computeStatus(endDate: Date): string {
  const now = new Date();
  const days = (endDate.getTime() - now.getTime()) / (1000 * 60 * 60 * 24);
  if (days < 0) return 'VENCIDA';
  if (days <= 30) return 'A_VENCER';
  return 'ATIVA';
}

function buildInstallmentDates(startDate: Date, paymentType: string, installments: number): Date[] {
  const intervalMonths: Record<string, number> = { MENSAL: 1, TRIMESTRAL: 3, SEMESTRAL: 6, ANUAL: 12, UNICO: 0 };
  const interval = intervalMonths[paymentType] ?? 1;
  if (interval === 0 || installments <= 1) return [new Date(startDate)];
  const dates: Date[] = [];
  for (let i = 0; i < installments; i++) {
    dates.push(addMonthsSafeUTC(startDate, i * interval));
  }
  return dates;
}

// POST — fecha a venda (GANHO) e gera a apólice vinculada + boletos (opcional)
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const { user, where } = await ownerScope();
  if (!user) return NextResponse.json({ error: 'Não autenticado' }, { status: 401 });

  const deal = await prisma.deal.findFirst({ where: { id: params.id, ...where } });
  if (!deal) return NextResponse.json({ error: 'Oportunidade não encontrada' }, { status: 404 });

  // Já existe apólice para esta venda? Não duplica.
  const existing = await prisma.policy.findFirst({ where: { dealId: deal.id } });
  if (existing) {
    await prisma.deal.update({ where: { id: deal.id }, data: { stage: 'GANHO', status: 'WON', probability: 100 } });
    return NextResponse.json({ policy: existing, boletos: 0, alreadyExisted: true });
  }

  const body = await req.json().catch(() => ({}));

  // Cliente: precisa estar vinculado (amarração). Usa o do deal ou o enviado no fechamento.
  const clientId = deal.clientId || body.clientId || null;
  if (!clientId) {
    return NextResponse.json(
      { error: 'Vincule um cliente à oportunidade antes de fechar a venda.' },
      { status: 400 },
    );
  }
  const client = await prisma.client.findFirst({ where: { id: clientId, orgId: deal.orgId } });
  if (!client) return NextResponse.json({ error: 'Cliente não encontrado' }, { status: 404 });

  const org = await prisma.organization.findUnique({
    where: { id: deal.orgId },
    select: { segment: true, treEnabled: true, stockRule: true },
  });
  const isSeguros = !org || org.segment === 'SEGUROS';
  const isImob = org?.segment === 'IMOBILIARIA';
  const prefix = isSeguros ? 'AP' : isImob ? 'IMOB' : 'PED';
  const itemWord = isSeguros ? 'Apólice' : isImob ? 'Fechamento' : 'Pedido';

  const canDeliver = org?.segment === 'INDUSTRIA_DISTRIBUIDORA' && !!org?.treEnabled;
  const deliveryMode = canDeliver && body.deliveryMode ? String(body.deliveryMode).toUpperCase() : null;
  const dAddress = String(body.deliveryAddress ?? client.address ?? '').trim();
  const dCity = String(body.deliveryCity ?? client.city ?? '').trim();
  const dState = String(body.deliveryState ?? client.state ?? '').trim().toUpperCase().slice(0, 2);

  if (deliveryMode === 'ENTREGA' && (!dAddress || !dCity || dState.length !== 2)) {
    return NextResponse.json(
      { error: 'Informe endereço, cidade e UF de entrega (ou marque retirada no local).' },
      { status: 400 },
    );
  }

  // Datas de vigência / recompra (padrão: hoje + 1 ano para seguros, hoje + 30 dias para B2B)
  const startDate = body.startDate ? parseDueDate(body.startDate) : parseDueDate(todayBrazilYMD());
  const defaultEnd = new Date(startDate);
  if (isSeguros) defaultEnd.setUTCFullYear(defaultEnd.getUTCFullYear() + 1);
  else defaultEnd.setUTCDate(defaultEnd.getUTCDate() + 30);
  const endDate = body.endDate ? parseDueDate(body.endDate) : defaultEnd;

  // Número automático (AP-ANO-0001 ou PED-ANO-0001), editável pelo usuário
  const year = startDate.getUTCFullYear();
  let number = String(body.number || '').trim();
  if (!number) {
    const count = await prisma.policy.count({ where: { orgId: deal.orgId, number: { startsWith: `${prefix}-${year}-` } } });
    number = `${prefix}-${year}-${String(count + 1).padStart(4, '0')}`;
  }
  // Garante unicidade
  let n = 1;
  const base = number;
  while (await prisma.policy.findFirst({ where: { orgId: deal.orgId, number } })) {
    number = `${base}-${n++}`;
  }

  const paymentType = String(body.paymentType || 'UNICO');
  const installments = Math.max(1, Number(body.installments) || 1);

  const orderQty = deal.quantity ?? (body.quantity ? Math.max(1, Math.round(Number(body.quantity))) : null);
  const propertyId = body.propertyId || deal.propertyId || null;
  const negotiatedValue = toMoney(body.negotiatedValue ?? deal.premium ?? deal.value);
  const imobCommission = isImob
    ? (toMoney(body.commission) || deal.commission || Math.round(negotiatedValue * 0.06 * 100) / 100)
    : (deal.commission || 0);
  const receivableTotal = isImob ? imobCommission : (deal.premium || 0);

  // Transação: cria apólice/fechamento, reserva estoque (indústria), marca venda como ganha, (opcional) gera boletos
  let result: { policy: any; boletosCount: number };
  try {
    result = await prisma.$transaction(async (tx) => {
      const policy = await tx.policy.create({
        data: {
          number,
          product: deal.product,
          insurer: String(body.insurer || '').trim(),
          clientId: client.id,
          clientName: client.name,
          premium: receivableTotal,
          commission: imobCommission,
          startDate,
          endDate,
          status: computeStatus(endDate),
          dealId: deal.id,
          propertyId,
          orgId: deal.orgId,
          ownerId: deal.ownerId,
          paymentType,
          installments,
          quantity: orderQty,
          ...(deliveryMode
            ? {
                deliveryMode,
                deliveryAddress: deliveryMode === 'ENTREGA' ? dAddress : null,
                deliveryCity: deliveryMode === 'ENTREGA' ? dCity : null,
                deliveryState: deliveryMode === 'ENTREGA' ? dState : null,
                deliveryZip: body.deliveryZip ? String(body.deliveryZip).trim() : null,
                deliveryWindow: body.deliveryWindow ? String(body.deliveryWindow).trim() : null,
                deliveryDate: body.deliveryDate ? String(body.deliveryDate).slice(0, 10) : null,
                deliveryNotes: body.deliveryNotes ? String(body.deliveryNotes).trim() : null,
              }
            : {}),
          notes: [
            `${isSeguros ? 'Gerada' : 'Gerado'} a partir da venda: ${deal.title}`,
            isImob && negotiatedValue > 0 ? `Valor negociado do imóvel: R$ ${negotiatedValue.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}` : '',
            orderQty ? `Quantidade: ${orderQty.toLocaleString('pt-BR')}` : '',
            deal.notes ? `\n${deal.notes}` : '',
          ]
            .filter(Boolean)
            .join('\n'),
        },
      });

      if (isImob && propertyId) {
        const prop = await tx.property.findFirst({ where: { id: propertyId, orgId: deal.orgId } });
        if (prop) {
          const isRent = deal.product === 'LOCACAO_IMOVEL' || prop.purpose === 'LOCACAO';
          await tx.property.update({
            where: { id: prop.id },
            data: { status: isRent ? 'LOCADO' : 'VENDIDO' },
          });
        }
      }

      const reservation = await reserveForOrder(tx, {
        orgId: deal.orgId,
        segment: org?.segment || 'SEGUROS',
        stockRule: org?.stockRule || 'AVISAR',
        productCode: deal.product,
        quantity: orderQty,
        policyId: policy.id,
        policyNumber: policy.number,
        userId: user.id,
        userName: user.name,
      });

      if (reservation.reservedQty > 0 || reservation.alert) {
        await tx.policy.update({
          where: { id: policy.id },
          data: {
            stockReservedQty: reservation.reservedQty,
            stockAlert: reservation.alert,
          },
        });
      }

      await tx.deal.update({
        where: { id: deal.id },
        data: { stage: 'GANHO', status: 'WON', probability: 100, clientId: client.id },
      });

      let boletosCount = 0;
      if (body.generateBoletos && receivableTotal > 0) {
        const defaultFirstDue = new Date(startDate);
        defaultFirstDue.setUTCDate(defaultFirstDue.getUTCDate() + 30);
        const firstDue = body.firstDueDate ? parseDueDate(body.firstDueDate) : defaultFirstDue;
        const dates = buildInstallmentDates(firstDue, paymentType, installments);
        const perParcel = Math.round((receivableTotal / dates.length) * 100) / 100;
        await tx.boleto.createMany({
          data: dates.map((date, i) => ({
            clientId: client.id,
            clientName: client.name,
            policyId: policy.id,
            dealId: deal.id,
            orgId: deal.orgId,
            ownerId: deal.ownerId,
            description: `Parcela ${i + 1}/${dates.length} — ${itemWord} ${number}`,
            amount: perParcel,
            dueDate: date,
            status: 'PENDENTE',
            origin: 'AUTO',
            installmentNumber: i + 1,
            installmentTotal: dates.length,
          })),
        });
        boletosCount = dates.length;
      }

      return { policy, boletosCount };
    });
  } catch (err) {
    if (err instanceof StockConflictError) {
      return NextResponse.json({ error: err.message }, { status: 409 });
    }
    throw err;
  }

  let deliveryResult: { ok: boolean; pending?: boolean; error?: string } | null = null;
  if (deliveryMode === 'ENTREGA') {
    deliveryResult = await sendDeliveryToTre(result.policy.id);
  }

  const freshPolicy = await prisma.policy.findUnique({ where: { id: result.policy.id } });
  return NextResponse.json(
    { policy: freshPolicy ?? result.policy, boletos: result.boletosCount, deliveryResult },
    { status: 201 },
  );
}
