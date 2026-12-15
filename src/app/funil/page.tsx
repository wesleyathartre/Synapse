'use client';

import { useEffect, useState } from 'react';
import { Plus, GripVertical, Phone, Loader2, Trophy, CheckCircle2, AlertCircle, Trash2, Pencil, MessageSquareText } from 'lucide-react';
import { Modal, Field, Input, Select, Textarea, Button, Badge } from '@/components/ui';
import { WhatsAppOrderModal } from '@/components/WhatsAppOrderModal';
import { money, moneyShort, formatDate, cx } from '@/lib/format';
import { STAGES, IMOBILIARIA_STAGES } from '@/lib/constants';
import { useProducts } from '@/contexts/ProductsContext';
import { useSegment, useAuth } from '@/contexts/AuthContext';

interface Deal {
  id: string;
  title: string;
  product: string;
  stage: string;
  status: string;
  value: number;
  premium: number;
  commission: number;
  probability: number;
  expectedCloseDate: string | null;
  clientId: string | null;
  propertyId?: string | null;
  clientName: string;
  clientPhone: string | null;
  quantity?: number | null;
  notes?: string | null;
}

interface ClientOpt {
  id: string;
  name: string;
  phone: string;
  address?: string | null;
  city?: string | null;
  state?: string | null;
}

const emptyForm = (defaultProduct = 'AUTO') => ({
  clientId: '',
  propertyId: '',
  clientName: '',
  clientPhone: '',
  title: '',
  product: defaultProduct,
  stage: 'NOVO',
  premium: '',
  value: '',
  commission: '',
  probability: '50',
  expectedCloseDate: '',
  quantity: '',
  notes: '',
});

const toLocalDateStr = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const todayStr = () => toLocalDateStr(new Date());
const plusDaysStr = (days: number) => {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return toLocalDateStr(d);
};
const plusOneYearStr = () => {
  const d = new Date();
  d.setFullYear(d.getFullYear() + 1);
  return toLocalDateStr(d);
};
const emptyWinForm = (isSeguros = true) => ({
  clientId: '',
  propertyId: '',
  commission: '',
  insurer: '',
  number: '',
  startDate: todayStr(),
  endDate: isSeguros ? plusOneYearStr() : plusDaysStr(30),
  paymentType: 'UNICO',
  installments: '1',
  generateBoletos: true,
  firstDueDate: plusDaysStr(30),
  deliveryMode: 'ENTREGA',
  deliveryAddress: '',
  deliveryCity: '',
  deliveryState: '',
  deliveryZip: '',
  deliveryWindow: '',
  deliveryDate: plusDaysStr(2),
  deliveryNotes: '',
});

export default function FunilPage() {
  const { map: PRODUCTS, groups: PRODUCT_GROUPS, defaultProductCode } = useProducts();
  const { org } = useAuth();
  const labels = useSegment();
  const isSeguros = labels.code === 'SEGUROS';
  const isImob = labels.code === 'IMOBILIARIA';
  const stagesList = isImob ? IMOBILIARIA_STAGES : STAGES;
  const treEnabled = labels.code === 'INDUSTRIA_DISTRIBUIDORA' && !!org?.treEnabled;
  const [deals, setDeals] = useState<Deal[]>([]);
  const [clients, setClients] = useState<ClientOpt[]>([]);
  const [properties, setProperties] = useState<Array<{ id: string; code: string; title?: string | null; neighborhood: string; price: number; status: string }>>([]);
  const [insurers, setInsurers] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [editingDeal, setEditingDeal] = useState<Deal | null>(null);
  const [form, setForm] = useState(() => emptyForm(defaultProductCode));
  const [saving, setSaving] = useState(false);
  const [dragId, setDragId] = useState<string | null>(null);
  const [overStage, setOverStage] = useState<string | null>(null);
  // Fechamento de venda (gera apólice)
  const [winDeal, setWinDeal] = useState<Deal | null>(null);
  const [winForm, setWinForm] = useState(emptyWinForm());
  const [winSaving, setWinSaving] = useState(false);
  const [winError, setWinError] = useState('');
  const [deleteDeal, setDeleteDeal] = useState<Deal | null>(null);
  const [deletingDeal, setDeletingDeal] = useState(false);
  const [showWaModal, setShowWaModal] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const load = async () => {
    const res = await fetch('/api/deals?status=OPEN,WON');
    const data = await res.json();
    setDeals(Array.isArray(data.data) ? data.data : []);
    setLoading(false);
  };

  const loadClients = async () => {
    const res = await fetch('/api/clients');
    const data = await res.json();
    setClients(Array.isArray(data.data) ? data.data : []);
  };

  const loadInsurers = async () => {
    const res = await fetch('/api/insurers');
    if (res.ok) {
      const data = await res.json();
      setInsurers((data.data || []).filter((i: any) => i.active).map((i: any) => i.name));
    }
  };

  useEffect(() => {
    load();
    loadClients();
    loadInsurers();
    if (isImob) {
      fetch('/api/properties')
        .then((r) => r.json())
        .then((j) => setProperties(Array.isArray(j.data) ? j.data : []))
        .catch(() => undefined);
    }
  }, [isImob]);


  const byStage = (stage: string) => deals.filter((d) => d.stage === stage);
  const stageTotal = (stage: string) =>
    byStage(stage).reduce((acc, d) => acc + (d.premium || 0), 0);

  // ----- Drag & drop -----
  const onDrop = async (stage: string) => {
    setOverStage(null);
    const id = dragId;
    setDragId(null);
    if (!id) return;
    const deal = deals.find((d) => d.id === id);
    if (!deal || deal.stage === stage) return;

    // Ao mover para GANHO, abre o fechamento da venda (gera a apólice) em vez de só mudar a etapa
    if (stage === 'GANHO') {
      openWin(deal);
      return;
    }

    // otimista
    setDeals((prev) => prev.map((d) => (d.id === id ? { ...d, stage } : d)));
    await fetch(`/api/deals/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ stage }),
    });
    load();
  };

  const openWin = (deal: Deal) => {
    setWinDeal(deal);
    setWinError('');
    const cli = clients.find((c) => c.id === deal.clientId);
    setWinForm({
      ...emptyWinForm(isSeguros),
      clientId: deal.clientId || '',
      propertyId: deal.propertyId || '',
      commission: isImob
        ? String(deal.commission > 0 ? deal.commission : Math.round((deal.premium || 0) * 0.06 * 100) / 100 || '')
        : '',
      deliveryAddress: cli?.address || '',
      deliveryCity: cli?.city || '',
      deliveryState: cli?.state || '',
    });
  };

  const handleWin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!winDeal) return;
    setWinSaving(true);
    setWinError('');
    try {
      const res = await fetch(`/api/deals/${winDeal.id}/win`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...winForm,
          deliveryMode: treEnabled ? winForm.deliveryMode : undefined,
          installments: Number(winForm.installments) || 1,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        setWinDeal(null);
        await load();
        const delivNote = data.deliveryResult
          ? data.deliveryResult.ok
            ? ' Entrega enviada ao TRE.'
            : data.deliveryResult.pending
              ? ' Entrega aguardando sincronização com o TRE.'
              : ` Aviso na entrega: ${data.deliveryResult.error}`
          : '';
        const stockNote = data.policy?.stockAlert ? ` (${data.policy.stockAlert})` : '';
        setFeedback({
          type: 'ok',
          text:
            `Venda fechada! ${labels.itemSingular} ${data.policy?.number || ''} ${isSeguros ? 'criada' : 'criado'}` +
            (data.boletos ? ` com ${data.boletos} boleto(s).` : '.') +
            delivNote +
            stockNote,
        });
      } else {
        setWinError(data.error || 'Erro ao fechar a venda.');
      }
    } finally {
      setWinSaving(false);
    }
  };

  const openCreateDeal = () => {
    setEditingDeal(null);
    setForm(emptyForm(defaultProductCode));
    setShowForm(true);
  };

  const openEditDeal = (deal: Deal) => {
    setEditingDeal(deal);
    setForm({
      clientId: deal.clientId || '',
      propertyId: deal.propertyId || '',
      clientName: deal.clientName || '',
      clientPhone: deal.clientPhone || '',
      title: deal.title || '',
      product: deal.product || defaultProductCode,
      stage: deal.stage || 'NOVO',
      premium: deal.premium ? String(deal.premium) : '',
      value: deal.value ? String(deal.value) : '',
      commission: deal.commission ? String(deal.commission) : '',
      probability: String(deal.probability ?? 50),
      expectedCloseDate: deal.expectedCloseDate ? deal.expectedCloseDate.slice(0, 10) : '',
      quantity: deal.quantity ? String(deal.quantity) : '',
      notes: deal.notes || '',
    });
    setShowForm(true);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const payload = {
        ...form,
        value: isSeguros ? form.value : form.premium,
        commission: isSeguros || isImob ? form.commission : 0,
        quantity: form.quantity ? Number(form.quantity) : null,
      };
      const res = await fetch(editingDeal ? `/api/deals/${editingDeal.id}` : '/api/deals', {
        method: editingDeal ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (res.ok) {
        setShowForm(false);
        setEditingDeal(null);
        setForm(emptyForm(defaultProductCode));
        load();
      } else {
        const err = await res.json().catch(() => ({}));
        alert(err.error || 'Erro ao salvar');
      }
    } finally {
      setSaving(false);
    }
  };

  const confirmDeleteDeal = async () => {
    if (!deleteDeal || deletingDeal) return;
    setDeletingDeal(true);
    setFeedback(null);
    try {
      const res = await fetch(`/api/deals/${deleteDeal.id}`, { method: 'DELETE' });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        setFeedback({ type: 'ok', text: `Oportunidade "${deleteDeal.clientName}" removida do funil.` });
        setDeleteDeal(null);
        await load();
      } else {
        setFeedback({ type: 'err', text: data.error || 'Não foi possível excluir a oportunidade.' });
        setDeleteDeal(null);
      }
    } catch {
      setFeedback({ type: 'err', text: 'Erro de conexão ao excluir oportunidade.' });
      setDeleteDeal(null);
    } finally {
      setDeletingDeal(false);
    }
  };

  const openDeals = deals.filter((d) => d.status !== 'WON');
  const wonDeals = deals.filter((d) => d.status === 'WON');
  const totalPipeline = openDeals.reduce((a, d) => a + (d.premium || 0), 0);

  return (
    <div className="p-5 md:p-8 h-full flex flex-col">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-5">
        <div>
          <h1 className="text-2xl md:text-3xl font-bold text-slate-800">Funil de Vendas</h1>
          <p className="text-slate-500 text-sm mt-1">
            {loading
              ? 'Carregando oportunidades...'
              : `${openDeals.length} em andamento · ${wonDeals.length} ganhas · ${money(totalPipeline)} em pipeline`}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button id="btn-wa-funil" variant="secondary" onClick={() => setShowWaModal(true)}>
            <MessageSquareText size={18} className="text-emerald-600" /> {labels.whatsappCtaLabel}
          </Button>
          <Button onClick={openCreateDeal}>
            <Plus size={18} /> Nova oportunidade
          </Button>
        </div>
      </div>

      {feedback && (
        <div
          className={`mb-4 rounded-xl px-4 py-3 text-sm flex items-center justify-between gap-3 border ${
            feedback.type === 'ok'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-red-50 border-red-200 text-red-700'
          }`}
        >
          <span className="flex items-center gap-2">
            {feedback.type === 'ok' ? <CheckCircle2 size={16} /> : <AlertCircle size={16} />}
            {feedback.text}
          </span>
          <button type="button" onClick={() => setFeedback(null)} className="text-xs opacity-70 hover:opacity-100">
            Fechar
          </button>
        </div>
      )}

      {loading ? (
        <div className="flex-1 flex items-center justify-center text-slate-400">
          <Loader2 className="animate-spin" />
        </div>
      ) : (
        <div className="flex-1 overflow-x-auto pb-4">
          <div className="flex gap-4 h-full min-w-max">
            {stagesList.map((stage) => {
              const items = byStage(stage.key);
              const isOver = overStage === stage.key;
              return (
                <div
                  key={stage.key}
                  onDragOver={(e) => {
                    e.preventDefault();
                    setOverStage(stage.key);
                  }}
                  onDragLeave={() => setOverStage((s) => (s === stage.key ? null : s))}
                  onDrop={() => onDrop(stage.key)}
                  className={cx(
                    'w-72 shrink-0 flex flex-col rounded-xl bg-slate-100/70 transition-colors',
                    isOver && 'bg-brand-50 ring-2 ring-brand-300',
                  )}
                >
                  {/* Cabeçalho da coluna */}
                  <div className="px-3 py-3 flex items-center justify-between sticky top-0">
                    <div className="flex items-center gap-2">
                      <span className="w-2.5 h-2.5 rounded-full" style={{ background: stage.color }} />
                      <span className="font-bold text-sm text-slate-700">{stage.label}</span>
                      <span className="text-xs text-slate-400">({items.length})</span>
                    </div>
                    <span className="text-xs font-semibold text-slate-500">{moneyShort(stageTotal(stage.key))}</span>
                  </div>

                  {/* Cards */}
                  <div className="flex-1 overflow-y-auto px-2 pb-2 space-y-2 no-scrollbar min-h-[120px]">
                    {items.map((deal) => {
                      const prod = PRODUCTS[deal.product] || { label: deal.product, color: '#94a3b8', emoji: '' };
                      const isWon = deal.status === 'WON' || deal.stage === 'GANHO';
                      return (
                        <div
                          key={deal.id}
                          draggable={!isWon}
                          onDragStart={() => !isWon && setDragId(deal.id)}
                          onDragEnd={() => setDragId(null)}
                          className={cx(
                            'bg-white rounded-lg border p-3 shadow-sm transition-shadow',
                            isWon
                              ? 'border-emerald-200 bg-emerald-50/30'
                              : 'border-slate-200 cursor-grab active:cursor-grabbing hover:shadow-md',
                            dragId === deal.id && 'opacity-50',
                          )}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <span
                              className="text-[10px] font-bold px-1.5 py-0.5 rounded"
                              style={{ background: `${prod.color}18`, color: prod.color }}
                            >
                              {prod.emoji} {prod.label}
                            </span>
                            {isWon ? (
                              <div className="flex items-center gap-1.5 shrink-0">
                                <Badge color="emerald">✓ Ganho</Badge>
                                <button
                                  type="button"
                                  title="Excluir oportunidade"
                                  onClick={(e) => { e.stopPropagation(); setFeedback(null); setDeleteDeal(deal); }}
                                  className="text-slate-300 hover:text-red-600 transition-colors"
                                >
                                  <Trash2 size={13} />
                                </button>
                              </div>
                            ) : (
                              <div className="flex items-center gap-1 shrink-0">
                                <button
                                  type="button"
                                  title="Editar valor e dados"
                                  onClick={(e) => { e.stopPropagation(); openEditDeal(deal); }}
                                  className="text-slate-300 hover:text-brand-600 transition-colors"
                                >
                                  <Pencil size={13} />
                                </button>
                                <button
                                  type="button"
                                  title={labels.winActionTitle}
                                  onClick={(e) => { e.stopPropagation(); openWin(deal); }}
                                  className="text-slate-300 hover:text-emerald-600 transition-colors"
                                >
                                  <Trophy size={13} />
                                </button>
                                <button
                                  type="button"
                                  title="Excluir oportunidade"
                                  onClick={(e) => { e.stopPropagation(); setFeedback(null); setDeleteDeal(deal); }}
                                  className="text-slate-300 hover:text-red-600 transition-colors"
                                >
                                  <Trash2 size={13} />
                                </button>
                                <GripVertical size={14} className="text-slate-300" />
                              </div>
                            )}
                          </div>
                          <p className="text-sm font-semibold text-slate-800 mt-2 leading-snug">{deal.clientName}</p>
                          {deal.title && (
                            <p className="text-xs text-slate-500 mt-0.5 truncate" title={deal.title}>{deal.title}</p>
                          )}
                          {deal.quantity ? (
                            <span className="inline-block mt-1 text-[11px] font-semibold px-1.5 py-0.5 rounded bg-slate-100 text-slate-600">
                              Qtd: {deal.quantity.toLocaleString('pt-BR')}
                            </span>
                          ) : null}
                          {deal.clientPhone && (
                            <p className="text-xs text-slate-400 flex items-center gap-1 mt-0.5">
                              <Phone size={11} /> {deal.clientPhone}
                            </p>
                          )}
                          <div className="flex items-center justify-between mt-2.5">
                            {isWon ? (
                              <span className="text-sm font-bold text-emerald-600">{money(deal.premium)}</span>
                            ) : (
                              <button
                                type="button"
                                onClick={(e) => { e.stopPropagation(); openEditDeal(deal); }}
                                title="Clique para editar o valor"
                                className="inline-flex items-center gap-1 text-sm font-bold text-emerald-600 hover:text-emerald-700 hover:underline"
                              >
                                {money(deal.premium)}
                                <Pencil size={11} className="text-slate-400" />
                              </button>
                            )}
                            <Badge color="slate">{deal.probability}%</Badge>
                          </div>
                          {deal.expectedCloseDate && (
                            <p className="text-[11px] text-slate-400 mt-1.5">
                              Previsão: {formatDate(deal.expectedCloseDate)}
                            </p>
                          )}
                        </div>
                      );
                    })}
                    {items.length === 0 && (
                      <div className="text-center text-xs text-slate-300 py-8 border-2 border-dashed border-slate-200 rounded-lg">
                        Arraste cards para cá
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Modal nova / editar oportunidade */}
      <Modal
        open={showForm}
        onClose={() => { setShowForm(false); setEditingDeal(null); }}
        title={editingDeal ? 'Editar oportunidade' : 'Nova oportunidade'}
        icon={editingDeal ? <Pencil size={18} className="text-brand-600" /> : <Plus size={18} className="text-brand-600" />}
      >
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {editingDeal ? (
              <Field label="Cliente">
                <Input value={form.clientName} onChange={(e) => setForm({ ...form, clientName: e.target.value })} required />
              </Field>
            ) : (
              <Field label="Cliente *">
                <Select
                  value={form.clientId}
                  onChange={(e) => {
                    const c = clients.find((x) => x.id === e.target.value);
                    setForm({ ...form, clientId: e.target.value, clientName: c?.name || '', clientPhone: c?.phone || '' });
                  }}
                  required
                >
                  <option value="">Selecione o cliente...</option>
                  {clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </Select>
              </Field>
            )}
            <Field label="Telefone">
              <Input value={form.clientPhone} onChange={(e) => setForm({ ...form, clientPhone: e.target.value })} placeholder="(11) 90000-0000" />
            </Field>
            {editingDeal && (
              <Field label="Título / descrição">
                <Input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} />
              </Field>
            )}
            <Field label="Produto">
              <Select value={form.product} onChange={(e) => setForm({ ...form, product: e.target.value })}>
                {PRODUCT_GROUPS.map((g) => (
                  <optgroup key={g.key} label={g.label}>
                    {g.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                  </optgroup>
                ))}
              </Select>
            </Field>
            <Field label="Etapa">
              <Select value={form.stage} onChange={(e) => setForm({ ...form, stage: e.target.value })}>
                {STAGES.map((s) => (
                  <option key={s.key} value={s.key}>{s.label}</option>
                ))}
              </Select>
            </Field>
            <Field label={labels.dealValueField}>
              <Input type="number" step="0.01" value={form.premium} onChange={(e) => setForm({ ...form, premium: e.target.value })} placeholder="0,00" />
            </Field>
            {isSeguros && (
              <Field label="Comissão (R$)">
                <Input type="number" step="0.01" value={form.commission} onChange={(e) => setForm({ ...form, commission: e.target.value })} placeholder="0,00" />
              </Field>
            )}
            <Field label={labels.whatsappQtyLabel}>
              <Input type="number" min="1" step="1" value={form.quantity} onChange={(e) => setForm({ ...form, quantity: e.target.value })} placeholder="Opcional" />
            </Field>
            <Field label="Probabilidade (%)">
              <Input type="number" min="0" max="100" value={form.probability} onChange={(e) => setForm({ ...form, probability: e.target.value })} />
            </Field>
            <Field label="Previsão de fechamento">
              <Input type="date" value={form.expectedCloseDate} onChange={(e) => setForm({ ...form, expectedCloseDate: e.target.value })} />
            </Field>
          </div>
          <Field label="Observações / conversa original">
            <Textarea rows={3} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} placeholder="Detalhes do pedido ou texto copiado do WhatsApp..." />
          </Field>
          {!editingDeal && clients.length === 0 && (
            <p className="text-xs text-amber-600 bg-amber-50 rounded-lg px-3 py-2">
              Cadastre um cliente antes de criar uma oportunidade (ou converta um lead).
            </p>
          )}
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={() => { setShowForm(false); setEditingDeal(null); }}>Cancelar</Button>
            <Button type="submit" disabled={saving || (!editingDeal && !form.clientId)}>
              {saving ? 'Salvando...' : editingDeal ? 'Salvar alterações' : 'Criar oportunidade'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Modal fechar venda */}
      <Modal
        open={!!winDeal}
        onClose={() => setWinDeal(null)}
        title={labels.winActionTitle}
        icon={<Trophy size={18} className="text-emerald-600" />}
      >
        {winDeal && (
          <form onSubmit={handleWin} className="space-y-4">
            {winError && (
              <div className="bg-red-50 border border-red-200 text-red-700 text-sm rounded-lg px-3 py-2">
                {winError}
              </div>
            )}
            <div className="rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-600">
              <span className="font-semibold text-slate-800">{winDeal.clientName}</span> ·{' '}
              {PRODUCTS[winDeal.product]?.label || winDeal.product} · {labels.dealValueLabel} {money(winDeal.premium)}
              {isSeguros && ` · Comissão ${money(winDeal.commission)}`}
            </div>

            {!winDeal.clientId && (
              <Field label="Vincular cliente *">
                <Select value={winForm.clientId} onChange={(e) => setWinForm({ ...winForm, clientId: e.target.value })} required>
                  <option value="">Selecione o cliente...</option>
                  {clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </Select>
              </Field>
            )}

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <Field label={isSeguros ? 'Seguradora' : 'Fornecedor (opcional)'}>
                <Select value={winForm.insurer} onChange={(e) => setWinForm({ ...winForm, insurer: e.target.value })}>
                  <option value="">{isSeguros ? 'Selecione...' : 'Direto / fábrica própria'}</option>
                  {insurers.map((name) => <option key={name} value={name}>{name}</option>)}
                </Select>
              </Field>
              <Field label={isSeguros ? 'Nº da apólice (deixe vazio p/ gerar)' : 'Nº do pedido (deixe vazio p/ gerar)'}>
                <Input value={winForm.number} onChange={(e) => setWinForm({ ...winForm, number: e.target.value })} placeholder="Automático" />
              </Field>
              <Field label={isSeguros ? 'Início da vigência' : 'Data do pedido'}>
                <Input type="date" value={winForm.startDate} onChange={(e) => setWinForm({ ...winForm, startDate: e.target.value })} />
              </Field>
              <Field label={isSeguros ? 'Renovação (fim)' : 'Previsão de recompra'}>
                <Input type="date" value={winForm.endDate} onChange={(e) => setWinForm({ ...winForm, endDate: e.target.value })} />
              </Field>
              <Field label="Forma de pagamento">
                <Select value={winForm.paymentType} onChange={(e) => setWinForm({ ...winForm, paymentType: e.target.value })}>
                  <option value="UNICO">À vista (único)</option>
                  <option value="MENSAL">Mensal</option>
                  <option value="TRIMESTRAL">Trimestral</option>
                  <option value="SEMESTRAL">Semestral</option>
                  <option value="ANUAL">Anual</option>
                </Select>
              </Field>
              <Field label="Nº de parcelas">
                <Input
                  type="number"
                  min="1"
                  max="12"
                  value={winForm.installments}
                  disabled={winForm.paymentType === 'UNICO'}
                  onChange={(e) => setWinForm({ ...winForm, installments: e.target.value })}
                />
              </Field>
            </div>

            {isImob && (
              <div className="rounded-xl border border-blue-200 bg-blue-50/70 p-3 space-y-3">
                <p className="text-xs text-blue-900">
                  <strong>Comissão a receber:</strong> os boletos e o lançamento no Financeiro são gerados apenas sobre a comissão da imobiliária (não sobre o valor total do imóvel).
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <Field label="Imóvel fechado">
                    <Select value={winForm.propertyId} onChange={(e) => setWinForm({ ...winForm, propertyId: e.target.value })}>
                      <option value="">Opcional...</option>
                      {properties.map((p) => (
                        <option key={p.id} value={p.id}>{p.code} — {p.title || p.neighborhood}</option>
                      ))}
                    </Select>
                  </Field>
                  <Field label="Comissão a receber (R$) *">
                    <Input
                      type="number"
                      step="0.01"
                      min="0"
                      value={winForm.commission}
                      onChange={(e) => setWinForm({ ...winForm, commission: e.target.value })}
                      required={isImob}
                      placeholder="Ex.: 18000"
                    />
                  </Field>
                </div>
              </div>
            )}

            <label className="flex items-center gap-2 text-sm text-slate-700">
              <input
                type="checkbox"
                checked={winForm.generateBoletos}
                onChange={(e) => setWinForm({ ...winForm, generateBoletos: e.target.checked })}
                className="w-4 h-4 rounded border-slate-300 text-brand-600"
              />
              Gerar boletos automaticamente
            </label>
            {winForm.generateBoletos && (
              <Field label="1º vencimento">
                <Input type="date" value={winForm.firstDueDate} onChange={(e) => setWinForm({ ...winForm, firstDueDate: e.target.value })} />
              </Field>
            )}

            {treEnabled && (
              <div className="rounded-xl border border-slate-200 bg-slate-50/80 p-3 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-slate-700 uppercase tracking-wide">Logística / Entrega (TRE)</span>
                  <div className="flex gap-2 text-xs">
                    <button
                      type="button"
                      onClick={() => setWinForm({ ...winForm, deliveryMode: 'ENTREGA' })}
                      className={`px-2.5 py-1 rounded-lg font-semibold ${winForm.deliveryMode === 'ENTREGA' ? 'bg-brand-600 text-white' : 'bg-white border border-slate-200 text-slate-600'}`}
                    >
                      Entrega via TRE
                    </button>
                    <button
                      type="button"
                      onClick={() => setWinForm({ ...winForm, deliveryMode: 'RETIRADA' })}
                      className={`px-2.5 py-1 rounded-lg font-semibold ${winForm.deliveryMode === 'RETIRADA' ? 'bg-slate-800 text-white' : 'bg-white border border-slate-200 text-slate-600'}`}
                    >
                      Retirada no local
                    </button>
                  </div>
                </div>
                {winForm.deliveryMode === 'ENTREGA' && (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    <div className="md:col-span-2">
                      <Field label="Endereço de entrega *">
                        <Input value={winForm.deliveryAddress} onChange={(e) => setWinForm({ ...winForm, deliveryAddress: e.target.value })} placeholder="Rua, número, bairro" required />
                      </Field>
                    </div>
                    <Field label="Cidade *">
                      <Input value={winForm.deliveryCity} onChange={(e) => setWinForm({ ...winForm, deliveryCity: e.target.value })} required />
                    </Field>
                    <div className="grid grid-cols-2 gap-2">
                      <Field label="UF *">
                        <Input maxLength={2} value={winForm.deliveryState} onChange={(e) => setWinForm({ ...winForm, deliveryState: e.target.value.toUpperCase() })} placeholder="SP" required />
                      </Field>
                      <Field label="CEP">
                        <Input value={winForm.deliveryZip} onChange={(e) => setWinForm({ ...winForm, deliveryZip: e.target.value })} />
                      </Field>
                    </div>
                    <Field label="Data prevista">
                      <Input type="date" value={winForm.deliveryDate} onChange={(e) => setWinForm({ ...winForm, deliveryDate: e.target.value })} />
                    </Field>
                    <Field label="Janela / horário">
                      <Input value={winForm.deliveryWindow} onChange={(e) => setWinForm({ ...winForm, deliveryWindow: e.target.value })} placeholder="Ex.: Manhã 08h-12h" />
                    </Field>
                    <div className="md:col-span-2">
                      <Field label="Observação para o motorista">
                        <Input value={winForm.deliveryNotes} onChange={(e) => setWinForm({ ...winForm, deliveryNotes: e.target.value })} placeholder="Ex.: Portaria 2, falar com Marcos" />
                      </Field>
                    </div>
                  </div>
                )}
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="secondary" onClick={() => setWinDeal(null)}>Cancelar</Button>
              <Button type="submit" disabled={winSaving}>{winSaving ? 'Fechando...' : 'Fechar venda'}</Button>
            </div>
          </form>
        )}
      </Modal>

      <Modal
        open={!!deleteDeal}
        onClose={() => !deletingDeal && setDeleteDeal(null)}
        title="Excluir oportunidade"
        icon={<Trash2 size={18} className="text-red-600" />}
        maxWidth="max-w-md"
      >
        {deleteDeal && (
          <div className="space-y-4">
            <p className="text-sm text-slate-600 leading-relaxed">
              Tem certeza que deseja excluir a oportunidade de <strong className="text-slate-800">{deleteDeal.clientName}</strong>?
            </p>
            {deleteDeal.status === 'WON' && (
              <div className="text-xs text-slate-500 bg-slate-50 border border-slate-200 rounded-lg p-3">
                Isso remove o card do funil. Caso já tenha gerado {labels.itemSingular.toLowerCase()}/boletos, você também pode excluí-los nas telas de {labels.itemPlural} e Boletos.
              </div>
            )}
            <div className="flex justify-end gap-2 pt-1">
              <Button type="button" variant="secondary" disabled={deletingDeal} onClick={() => setDeleteDeal(null)}>
                Cancelar
              </Button>
              <Button type="button" variant="danger" disabled={deletingDeal} onClick={confirmDeleteDeal}>
                {deletingDeal ? <><Loader2 size={15} className="animate-spin" /> Excluindo...</> : 'Excluir oportunidade'}
              </Button>
            </div>
          </div>
        )}
      </Modal>
      <WhatsAppOrderModal
        open={showWaModal}
        onClose={() => setShowWaModal(false)}
        onCreated={async (res) => {
          setFeedback({
            type: 'ok',
            text: res.reusedClient
              ? `Cliente "${res.client.name}" reaproveitado pelo telefone e oportunidade "${res.deal.title}" criada no funil!`
              : `Oportunidade "${res.deal.title}" adicionada ao funil!`,
          });
          await Promise.all([load(), loadClients()]);
        }}
      />
    </div>
  );
}

