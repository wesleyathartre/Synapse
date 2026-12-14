/**
 * Assistente do Synapse CRM — responde perguntas consultando dados REAIS do banco.
 * ─────────────────────────────────────────────────────────────────────────────
 * A IA nunca "inventa": recebe apenas um pacote de dados já consultado (escopo do
 * usuário) e é instruída a responder somente com base nele. Se não houver chave de
 * LLM configurada, cai num resumo determinístico (os números continuam reais).
 *
 * LGPD: o contexto NÃO inclui CPF/CNPJ, data de nascimento nem endereço.
 */

import { prisma } from '@/lib/prisma';
import { chat, llmConfigured } from '@/lib/llm';
import { ACTIVE_POLICY_STATUSES, isBoletoOverdue, todayBounds } from '@/lib/domain-rules';
import { normalizeSegment, type SegmentCode } from '@/lib/segment';

type Scope = { orgId?: string; ownerId?: string };

const brl = (n: number) =>
  n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

function daysFromNow(days: number): Date {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return d;
}

interface Context {
  text: string;        // pacote de dados para a IA
  overview: string;    // resumo determinístico (fallback sem IA)
  segment: SegmentCode;
}

export async function buildContext(where: Scope, explicitSegment?: SegmentCode, orgId?: string): Promise<Context> {
  const targetOrgId = orgId || where.orgId;
  const now = new Date();
  const { startOfToday } = todayBounds(now);
  const in7 = daysFromNow(7);
  const in30 = daysFromNow(30);
  const activeStatus = { in: [...ACTIVE_POLICY_STATUSES] };

  // Consolida em poucas consultas leves para evitar esgotamento de conexões em serverless.
  const [orgRow, leads, clientsTotal, activePolicies, openBoletos, openDeals, openTasks] = await Promise.all([
    !explicitSegment && targetOrgId
      ? prisma.organization.findUnique({ where: { id: targetOrgId }, select: { segment: true } })
      : Promise.resolve(null),
    prisma.lead.findMany({
      where,
      select: { name: true, phone: true, interest: true, sdrScore: true, status: true, temp: true },
      orderBy: { createdAt: 'desc' },
    }),
    prisma.client.count({ where }),
    prisma.policy.findMany({
      where: { ...where, status: activeStatus },
      select: { number: true, clientName: true, product: true, endDate: true, premium: true, commission: true, status: true },
      orderBy: { endDate: 'asc' },
    }),
    prisma.boleto.findMany({
      where: { ...where, status: { in: ['PENDENTE', 'VENCIDO'] } },
      select: { clientName: true, description: true, amount: true, dueDate: true, status: true },
      orderBy: { dueDate: 'asc' },
    }),
    prisma.deal.findMany({
      where: { ...where, status: 'OPEN' },
      select: { stage: true, value: true, premium: true, commission: true },
    }),
    prisma.activity.findMany({
      where: { ...where, done: false },
      select: { dueDate: true },
    }),
  ]);

  const segment: SegmentCode = explicitSegment || normalizeSegment(orgRow?.segment);
  const isSeguros = segment === 'SEGUROS';

  const leadsTotal = leads.length;
  const statusMap = new Map<string, number>();
  const tempMap = new Map<string, number>();
  const hotLeads: typeof leads = [];
  for (const l of leads) {
    statusMap.set(l.status, (statusMap.get(l.status) || 0) + 1);
    tempMap.set(l.temp, (tempMap.get(l.temp) || 0) + 1);
    if (l.temp === 'QUENTE' && hotLeads.length < 10) hotLeads.push(l);
  }

  const policiesActive = activePolicies.length;
  let totalPremium = 0;
  let totalCommission = 0;
  const expiringPolicies: typeof activePolicies = [];
  for (const p of activePolicies) {
    totalPremium += p.premium || 0;
    totalCommission += p.commission || 0;
    if (
      expiringPolicies.length < 10 &&
      (p.status === 'ATIVA' || p.status === 'A_VENCER') &&
      p.endDate >= startOfToday &&
      p.endDate <= in30
    ) {
      expiringPolicies.push(p);
    }
  }

  let boletosPendCount = 0;
  let boletosPendSum = 0;
  let overdueCount = 0;
  let overdueSum = 0;
  const dueThisWeek: typeof openBoletos = [];
  for (const b of openBoletos) {
    const amt = b.amount || 0;
    if (isBoletoOverdue(b, startOfToday)) {
      overdueCount += 1;
      overdueSum += amt;
    } else {
      boletosPendCount += 1;
      boletosPendSum += amt;
      if (b.status === 'PENDENTE' && b.dueDate >= startOfToday && b.dueDate <= in7 && dueThisWeek.length < 15) {
        dueThisWeek.push(b);
      }
    }
  }

  const dealsOpen = openDeals.length;
  const stageMap = new Map<string, number>();
  let dealsValueSum = 0;
  let dealsPremiumSum = 0;
  let dealsCommissionSum = 0;
  for (const d of openDeals) {
    stageMap.set(d.stage, (stageMap.get(d.stage) || 0) + 1);
    dealsValueSum += d.value || 0;
    dealsPremiumSum += d.premium || 0;
    dealsCommissionSum += d.commission || 0;
  }

  const pendingTasks = openTasks.length;
  const overdueTasks = openTasks.filter((t) => t.dueDate < now).length;

  const fmtDate = (d: Date) => new Date(d).toLocaleDateString('pt-BR', { timeZone: 'UTC' });
  const byStatus = Array.from(statusMap.entries()).map(([k, v]) => `${k}: ${v}`).join(', ');
  const byTemp = Array.from(tempMap.entries()).map(([k, v]) => `${k}: ${v}`).join(', ');
  const byStage = Array.from(stageMap.entries()).map(([k, v]) => `${k}: ${v}`).join(', ');

  const lines: string[] = [];
  lines.push(`DATA DE HOJE: ${fmtDate(now)}`);
  lines.push('');
  lines.push('== LEADS ==');
  lines.push(`Total de leads: ${leadsTotal}`);
  lines.push(`Por status: ${byStatus || '—'}`);
  lines.push(`Por temperatura: ${byTemp || '—'}`);
  if (hotLeads.length) {
    lines.push('Leads QUENTES (nome | interesse | score | status | telefone):');
    hotLeads.forEach((l) =>
      lines.push(`  - ${l.name} | ${l.interest} | score ${l.sdrScore ?? '—'} | ${l.status} | ${l.phone}`),
    );
  }
  lines.push('');
  if (isSeguros) {
    lines.push('== CLIENTES & APÓLICES ==');
    lines.push(`Total de clientes: ${clientsTotal}`);
    lines.push(`Apólices ativas: ${policiesActive}`);
    lines.push(`Prêmio somado (ativas): ${brl(totalPremium)}`);
    lines.push(`Comissão somada (ativas): ${brl(totalCommission)}`);
    if (expiringPolicies.length) {
      lines.push('Apólices vencendo em até 30 dias (nº | cliente | produto | vencimento | prêmio):');
      expiringPolicies.forEach((p) =>
        lines.push(`  - ${p.number} | ${p.clientName} | ${p.product} | ${fmtDate(p.endDate)} | ${brl(p.premium)}`),
      );
    }
  } else {
    lines.push('== CLIENTES & PEDIDOS ==');
    lines.push(`Total de clientes: ${clientsTotal}`);
    lines.push(`Pedidos ativos: ${policiesActive}`);
    lines.push(`Valor vendido somado (ativos): ${brl(totalPremium)}`);
    if (expiringPolicies.length) {
      lines.push('Pedidos com recompra prevista em até 30 dias (nº | cliente | produto | data | valor):');
      expiringPolicies.forEach((p) =>
        lines.push(`  - ${p.number} | ${p.clientName} | ${p.product} | ${fmtDate(p.endDate)} | ${brl(p.premium)}`),
      );
    }
  }
  lines.push('');
  lines.push('== BOLETOS ==');
  lines.push(`Pendentes: ${boletosPendCount} (${brl(boletosPendSum)})`);
  lines.push(`Vencidos: ${overdueCount} (${brl(overdueSum)})`);
  if (!isSeguros) {
    lines.push(`Total a receber (em aberto): ${brl(boletosPendSum + overdueSum)}`);
  }
  if (dueThisWeek.length) {
    lines.push('Vencendo nos próximos 7 dias (cliente | descrição | valor | vencimento):');
    dueThisWeek.forEach((b) =>
      lines.push(`  - ${b.clientName} | ${b.description} | ${brl(b.amount)} | ${fmtDate(b.dueDate)}`),
    );
  }
  lines.push('');
  lines.push('== FUNIL / OPORTUNIDADES ==');
  lines.push(`Oportunidades abertas: ${dealsOpen}`);
  lines.push(`Por etapa: ${byStage || '—'}`);
  if (isSeguros) {
    lines.push(`Valor segurado em aberto: ${brl(dealsValueSum)}`);
    lines.push(`Prêmio em aberto: ${brl(dealsPremiumSum)}`);
    lines.push(`Comissão potencial: ${brl(dealsCommissionSum)}`);
  } else {
    lines.push(`Valor em aberto no funil: ${brl(dealsPremiumSum)}`);
  }
  lines.push('');
  lines.push('== TAREFAS ==');
  lines.push(`Pendentes: ${pendingTasks} (atrasadas: ${overdueTasks})`);

  const text = lines.join('\n');

  const overview = isSeguros
    ? [
        `📊 Resumo da sua base (${fmtDate(now)}):`,
        `• ${leadsTotal} leads (${byTemp || '—'})`,
        `• ${clientsTotal} clientes · ${policiesActive} apólices ativas · prêmio ${brl(totalPremium)}`,
        `• Boletos: ${boletosPendCount} pendentes (${brl(boletosPendSum)}), ${overdueCount} vencidos`,
        `• ${dueThisWeek.length} boleto(s) vencendo em 7 dias · ${expiringPolicies.length} apólice(s) a renovar em 30 dias`,
        `• Funil: ${dealsOpen} oportunidades abertas · comissão potencial ${brl(dealsCommissionSum)}`,
        `• Tarefas: ${pendingTasks} pendentes (${overdueTasks} atrasadas)`,
      ].join('\n')
    : [
        `📊 Resumo da sua base (${fmtDate(now)}):`,
        `• ${leadsTotal} leads (${byTemp || '—'})`,
        `• ${clientsTotal} clientes · ${policiesActive} pedidos ativos · valor vendido ${brl(totalPremium)}`,
        `• Boletos: ${boletosPendCount} pendentes (${brl(boletosPendSum)}), ${overdueCount} vencidos`,
        `• ${dueThisWeek.length} boleto(s) vencendo em 7 dias · ${expiringPolicies.length} pedido(s) com recompra em 30 dias`,
        `• Funil: ${dealsOpen} oportunidades abertas · valor em aberto ${brl(dealsPremiumSum)}`,
        `• Tarefas: ${pendingTasks} pendentes (${overdueTasks} atrasadas)`,
      ].join('\n');

  return { text, overview, segment };
}

function getSystemPrompt(isSeguros: boolean): string {
  const roleDesc = isSeguros
    ? 'Você é o assistente do Synapse CRM, um CRM para corretores de seguros.'
    : 'Você é o assistente do Synapse CRM, um CRM comercial B2B e financeiro.';
  return `${roleDesc}
Responda SEMPRE em português do Brasil, de forma direta e objetiva.
Regras invioláveis:
- Responda SOMENTE com base nos DADOS fornecidos abaixo. Não invente números, nomes ou datas.
- Se a informação pedida não estiver nos dados, diga claramente que não há essa informação na base.
- Use os valores exatos (moeda em R$) que aparecem nos dados.
- Seja conciso: use frases curtas ou bullets. Não repita todos os dados, responda o que foi perguntado.`;
}

export interface AssistantAnswer {
  answer: string;
  usedAI: boolean;
}

export async function answerQuestion(question: string, where: Scope, orgId?: string): Promise<AssistantAnswer> {
  const { text, overview, segment } = await buildContext(where, undefined, orgId);

  if (llmConfigured()) {
    try {
      const result = await chat(
        getSystemPrompt(segment === 'SEGUROS'),
        `PERGUNTA DO USUÁRIO: ${question}\n\nDADOS ATUAIS DA BASE:\n${text}`,
      );
      if (result) return { answer: result.text, usedAI: true };
    } catch (err) {
      console.error('[assistant:llm]', err);
    }
  }

  // Fallback determinístico (sem IA): entrega o resumo real da base.
  return {
    answer: `${overview}\n\n_(Este é o resumo direto da sua base. Para respostas em linguagem natural, configure uma chave de IA — GROQ_API_KEY (gratuita), OPENAI_API_KEY ou ANTHROPIC_API_KEY.)_`,
    usedAI: false,
  };
}
