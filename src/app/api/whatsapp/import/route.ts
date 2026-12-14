import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { ownerScope } from '@/lib/scope';
import { normalizeSegment } from '@/lib/segment';
import { toMoney, toPercent } from '@/lib/validation';
import { parseDueDate } from '@/lib/domain-rules';

export const dynamic = 'force-dynamic';

const OPEN_STAGES = new Set(['NOVO', 'CONTATO', 'PROPOSTA', 'NEGOCIACAO']);

function normalizeDigits(phone: string | null | undefined): string {
  return (phone || '').replace(/\D/g, '');
}

function parsePositiveInt(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  const n = Math.round(Number(v));
  return Number.isFinite(n) && n > 0 ? Math.min(n, 10_000_000) : null;
}

export async function POST(req: NextRequest) {
  const { user } = await ownerScope();
  if (!user) return NextResponse.json({ error: 'Não autenticado' }, { status: 401 });

  const body = await req.json().catch(() => ({} as Record<string, unknown>));
  const rawMessage = String(body.rawMessage || '').trim();
  const nome = String(body.nome || '').trim();
  const telefoneInput = String(body.telefone || '').trim();
  const produtoTexto = String(body.produtoTexto || '').trim();
  const produtoCodigo = String(body.produtoCodigo || '').trim();
  const prazo = String(body.prazo || '').trim();
  const quantidade = parsePositiveInt(body.quantidade);
  const valor = toMoney(body.valor);
  const stageRaw = String(body.stage || 'NOVO');
  const stage = OPEN_STAGES.has(stageRaw) ? stageRaw : 'NOVO';

  if (!rawMessage) {
    return NextResponse.json({ error: 'O texto original da conversa é obrigatório.' }, { status: 400 });
  }
  if (!nome) {
    return NextResponse.json({ error: 'Informe o nome do cliente na conferência.' }, { status: 400 });
  }

  const org = await prisma.organization.findUnique({
    where: { id: user.orgId },
    select: { segment: true },
  });
  const segment = normalizeSegment(org?.segment);
  const isSeguros = segment === 'SEGUROS';

  const productCode = produtoCodigo || (isSeguros ? 'AUTO' : 'FABRICACAO_PROPRIA');
  const phoneDigits = normalizeDigits(telefoneInput);
  const storedPhone = telefoneInput || 'Não informado';
  const commission = isSeguros ? toMoney(body.commission) : 0;
  const probability = toPercent(body.probability, 50);
  const expectedCloseDate =
    typeof body.expectedCloseDate === 'string' && body.expectedCloseDate.trim()
      ? parseDueDate(body.expectedCloseDate.trim())
      : null;

  const productRecord = await prisma.product.findFirst({
    where: { orgId: user.orgId, code: productCode },
    select: { label: true },
  });
  const displayProduct = produtoTexto || productRecord?.label || productCode;
  const qtyText = quantidade ? `${quantidade.toLocaleString('pt-BR')} un.` : '';

  const titleParts = [displayProduct];
  if (qtyText) titleParts.push(qtyText);
  const dealTitle = `${titleParts.join(' · ')} — ${nome}`.slice(0, 160);

  const summaryLines = [
    `[WhatsApp] ${displayProduct}`,
    quantidade ? `Quantidade: ${quantidade.toLocaleString('pt-BR')}` : '',
    valor > 0 ? `Valor citado: R$ ${valor.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}` : '',
    prazo ? `Prazo citado: ${prazo}` : '',
    '',
    '--- Conversa original ---',
    rawMessage,
  ]
    .filter((line, idx, arr) => !(line === '' && arr[idx - 1] === ''))
    .join('\n');

  try {
    const result = await prisma.$transaction(async (tx) => {
      // 1) Deduplicação de Cliente por telefone normalizado dentro do tenant
      let client: { id: string; name: string; phone: string } | null = null;
      let reusedClient = false;

      if (phoneDigits.length >= 8) {
        const orgClients = await tx.client.findMany({
          where: { orgId: user.orgId },
          select: { id: true, name: true, phone: true },
        });
        const match = orgClients.find((c) => {
          const d = normalizeDigits(c.phone);
          return d === phoneDigits || (c.phone === storedPhone && storedPhone !== 'Não informado');
        });
        if (match) {
          client = match;
          reusedClient = true;
        }
      }

      if (!client) {
        client = await tx.client.create({
          data: {
            name: nome,
            phone: storedPhone,
            orgId: user.orgId,
            ownerId: user.id,
          },
          select: { id: true, name: true, phone: true },
        });
      }

      // 2) Deduplicação / criação de Lead pelo telefone dentro do tenant
      let lead: { id: string; name: string; phone: string; notes: string | null } | null = null;
      let reusedLead = false;

      if (phoneDigits.length >= 8) {
        const orgLeads = await tx.lead.findMany({
          where: { orgId: user.orgId },
          select: { id: true, name: true, phone: true, notes: true },
        });
        const matchLead = orgLeads.find((l) => {
          const d = normalizeDigits(l.phone);
          return d === phoneDigits || (l.phone === storedPhone && storedPhone !== 'Não informado');
        });
        if (matchLead) {
          const updatedNotes = matchLead.notes
            ? `${matchLead.notes}\n\n${summaryLines}`
            : summaryLines;
          lead = await tx.lead.update({
            where: { id: matchLead.id },
            data: {
              status: 'CONVERTIDO',
              interest: productCode,
              notes: updatedNotes,
            },
            select: { id: true, name: true, phone: true, notes: true },
          });
          reusedLead = true;
        }
      }

      if (!lead) {
        lead = await tx.lead.create({
          data: {
            name: nome,
            phone: storedPhone,
            source: 'WHATSAPP',
            interest: productCode,
            status: 'CONVERTIDO',
            temp: 'QUENTE',
            notes: summaryLines,
            orgId: user.orgId,
            ownerId: user.id,
          },
          select: { id: true, name: true, phone: true, notes: true },
        });
      }

      // 3) Cria oportunidade ABERTA no funil (nunca fecha venda sozinho)
      const deal = await tx.deal.create({
        data: {
          title: dealTitle,
          product: productCode,
          stage,
          status: 'OPEN',
          value: valor,
          premium: valor,
          commission,
          probability,
          expectedCloseDate,
          quantity: quantidade,
          notes: summaryLines,
          clientId: client.id,
          clientName: client.name,
          clientPhone: client.phone,
          orgId: user.orgId,
          ownerId: user.id,
        },
      });

      // 4) Anexa registro de atividade com a conversa original
      await tx.activity.create({
        data: {
          type: 'WHATSAPP',
          title: isSeguros ? 'Solicitação via WhatsApp' : 'Pedido recebido via WhatsApp',
          description: summaryLines,
          dueDate: new Date(),
          done: true,
          doneAt: new Date(),
          dealId: deal.id,
          clientId: client.id,
          leadId: lead.id,
          orgId: user.orgId,
          ownerId: user.id,
        },
      });

      return { client, lead, deal, reusedClient, reusedLead };
    });

    return NextResponse.json({ ok: true, ...result }, { status: 201 });
  } catch (err) {
    console.error('[whatsapp:import]', err);
    return NextResponse.json(
      { error: 'Não foi possível salvar a oportunidade. Tente novamente.' },
      { status: 500 },
    );
  }
}
