'use client';

import { useEffect, useState } from 'react';
import { Plus, Search, FileText, Loader2, CalendarClock, Paperclip, Upload, Download, Trash2, CheckCircle2, AlertCircle, Truck, Ban } from 'lucide-react';
import { Card, Modal, Field, Input, Select, Button, Badge, Empty } from '@/components/ui';
import { money, formatDate, daysUntil } from '@/lib/format';
import { POLICY_STATUS } from '@/lib/constants';
import { ACTIVE_POLICY_STATUSES } from '@/lib/domain-rules';
import { useProducts } from '@/contexts/ProductsContext';
import { useSegment, useAuth } from '@/contexts/AuthContext';
import { DELIVERY_STATUS_LABEL } from '@/lib/tre';

interface Policy {
  id: string;
  number: string;
  product: string;
  insurer: string;
  clientName: string;
  premium: number;
  commission: number;
  startDate: string;
  endDate: string;
  status: string;
  deliveryMode?: string | null;
  deliveryAddress?: string | null;
  deliveryCity?: string | null;
  deliveryState?: string | null;
  deliveryZip?: string | null;
  deliveryWindow?: string | null;
  deliveryDate?: string | null;
  deliveryNotes?: string | null;
  deliveryStatus?: string | null;
  deliverySyncStatus?: string | null;
  deliverySyncError?: string | null;
  quantity?: number | null;
  stockAlert?: string | null;
}

interface Attachment {
  id: string;
  filename: string;
  mimeType: string;
  size: number;
  createdAt: string;
}

interface ClientOpt {
  id: string;
  name: string;
}

const ORDER_STATUS: Record<string, { label: string; color: string }> = {
  ATIVA: { label: 'Ativo', color: 'emerald' },
  A_VENCER: { label: 'Recompra próx.', color: 'amber' },
  VENCIDA: { label: 'Prazo vencido', color: 'red' },
  CANCELADA: { label: 'Cancelado', color: 'slate' },
  RENOVADA: { label: 'Atendido', color: 'blue' },
};

const emptyForm = (defaultProduct = 'AUTO') => ({
  number: '',
  product: defaultProduct,
  insurer: '',
  clientId: '',
  premium: '',
  commission: '',
  startDate: '',
  endDate: '',
  paymentType: 'UNICO',
  installments: '1',
  quantity: '',
});

export default function ApolicesPage() {
  const { map: PRODUCTS, groups: PRODUCT_GROUPS, defaultProductCode } = useProducts();
  const { org } = useAuth();
  const labels = useSegment();
  const isSeguros = labels.code === 'SEGUROS';
  const treEnabled = !isSeguros && !!org?.treEnabled;
  const statusMap = isSeguros ? POLICY_STATUS : ORDER_STATUS;
  const [policies, setPolicies] = useState<Policy[]>([]);
  const [clients, setClients] = useState<ClientOpt[]>([]);
  const [insurers, setInsurers] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState(() => emptyForm(defaultProductCode));
  const [saving, setSaving] = useState(false);

  // Anexos (PDF) da apólice
  const [attachPolicy, setAttachPolicy] = useState<Policy | null>(null);
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [attachLoading, setAttachLoading] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [attachError, setAttachError] = useState('');
  const [deletePolicy, setDeletePolicy] = useState<Policy | null>(null);
  const [deletingPolicy, setDeletingPolicy] = useState(false);
  const [cancelPolicy, setCancelPolicy] = useState<Policy | null>(null);
  const [cancellingPolicy, setCancellingPolicy] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [delivPolicy, setDelivPolicy] = useState<Policy | null>(null);
  const [delivForm, setDelivForm] = useState({ mode: 'ENTREGA', address: '', city: '', state: '', zip: '', window: '', date: '', notes: '' });
  const [delivEvents, setDelivEvents] = useState<Array<{ id: string; status: string; occurredAt: string; note?: string | null; proofUrl?: string | null }>>([]);
  const [delivSaving, setDelivSaving] = useState(false);

  // Mapa seguradora → comissão padrão (para cálculo automático)
  const [insurerCommissionMap, setInsurerCommissionMap] = useState<Record<string, number>>({});

  const load = async () => {
    setLoading(true);
    const params = new URLSearchParams();
    if (search) params.set('search', search);
    if (statusFilter) params.set('status', statusFilter);
    const res = await fetch(`/api/policies?${params}`);
    const data = await res.json();
    setPolicies(Array.isArray(data.data) ? data.data : []);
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
      const active = (data.data || []).filter((i: any) => i.active);
      setInsurers(active.map((i: any) => i.name));
      // Monta mapa nome → comissão padrão
      const map: Record<string, number> = {};
      active.forEach((i: any) => { map[i.name] = i.commission ?? 0; });
      setInsurerCommissionMap(map);
    }
  };

  useEffect(() => {
    load();
  }, [statusFilter]);

  useEffect(() => {
    loadClients();
    loadInsurers();
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await fetch('/api/policies', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(form),
      });
      if (res.ok) {
        setShowForm(false);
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

  const totalPremium = policies.reduce((a, p) => a + (p.premium || 0), 0);
  const totalCommission = policies.reduce((a, p) => a + (p.commission || 0), 0);
  const activeCount = policies.filter((p) => (ACTIVE_POLICY_STATUSES as readonly string[]).includes(p.status)).length;

  const openAttachments = async (p: Policy) => {
    setAttachPolicy(p);
    setAttachError('');
    setAttachments([]);
    setAttachLoading(true);
    try {
      const res = await fetch(`/api/policies/${p.id}/attachments`);
      const data = await res.json();
      setAttachments(Array.isArray(data.data) ? data.data : []);
    } finally {
      setAttachLoading(false);
    }
  };

  const uploadAttachment = async (file: File) => {
    if (!attachPolicy) return;
    setAttachError('');
    if (file.type !== 'application/pdf') {
      setAttachError('Somente arquivos PDF são aceitos.');
      return;
    }
    if (file.size > 8 * 1024 * 1024) {
      setAttachError('O arquivo deve ter até 8 MB.');
      return;
    }
    setUploading(true);
    try {
      const fd = new FormData();
      fd.append('file', file);
      const res = await fetch(`/api/policies/${attachPolicy.id}/attachments`, { method: 'POST', body: fd });
      if (res.ok) {
        await openAttachments(attachPolicy);
      } else {
        const err = await res.json().catch(() => ({}));
        setAttachError(err.error || 'Não foi possível enviar o arquivo.');
      }
    } finally {
      setUploading(false);
    }
  };

  const deleteAttachment = async (att: Attachment) => {
    if (!attachPolicy) return;
    if (!confirm(`Excluir "${att.filename}"?`)) return;
    const res = await fetch(`/api/policies/${attachPolicy.id}/attachments/${att.id}`, { method: 'DELETE' });
    if (res.ok) setAttachments((prev) => prev.filter((a) => a.id !== att.id));
  };

  const confirmDeletePolicy = async () => {
    if (!deletePolicy || deletingPolicy) return;
    setDeletingPolicy(true);
    setFeedback(null);
    try {
      const res = await fetch(`/api/policies/${deletePolicy.id}`, { method: 'DELETE' });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        setFeedback({
          type: 'ok',
          text: isSeguros
            ? `Apólice "${deletePolicy.number}" e seus boletos vinculados foram excluídos.`
            : `Pedido "${deletePolicy.number}" e seus boletos vinculados foram excluídos.`,
        });
        setDeletePolicy(null);
        await load();
      } else {
        setFeedback({
          type: 'err',
          text: data.error || `Não foi possível excluir ${isSeguros ? 'a apólice' : 'o pedido'}.`,
        });
        setDeletePolicy(null);
      }
    } catch {
      setFeedback({ type: 'err', text: `Erro de conexão ao excluir ${labels.itemSingular.toLowerCase()}.` });
      setDeletePolicy(null);
    } finally {
      setDeletingPolicy(false);
    }
  };

  const openDelivery = async (p: Policy) => {
    setDelivPolicy(p);
    setDelivForm({
      mode: p.deliveryMode || 'ENTREGA',
      address: p.deliveryAddress || '',
      city: p.deliveryCity || '',
      state: p.deliveryState || '',
      zip: p.deliveryZip || '',
      window: p.deliveryWindow || '',
      date: p.deliveryDate || '',
      notes: p.deliveryNotes || '',
    });
    setDelivEvents([]);
    const res = await fetch(`/api/policies/${p.id}/delivery`);
    if (res.ok) {
      const data = await res.json();
      setDelivEvents(Array.isArray(data.events) ? data.events : []);
    }
  };

  const submitDelivery = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!delivPolicy) return;
    setDelivSaving(true);
    setFeedback(null);
    try {
      const res = await fetch(`/api/policies/${delivPolicy.id}/delivery`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(delivForm),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        setDelivPolicy(null);
        await load();
        setFeedback({
          type: 'ok',
          text: delivForm.mode === 'RETIRADA'
            ? `Pedido ${delivPolicy.number} marcado como retirada no local.`
            : data.sent
              ? `Pedido ${delivPolicy.number} enviado ao TRE Logística.`
              : data.error || 'Pedido salvo e aguardando sincronização com o TRE.',
        });
      } else {
        setFeedback({ type: 'err', text: data.error || 'Erro ao enviar pedido para entrega.' });
      }
    } finally {
      setDelivSaving(false);
    }
  };

  return (
    <div className="p-5 md:p-8 max-w-6xl mx-auto">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-5">
        <div>
          <h1 className="text-2xl md:text-3xl font-bold text-slate-800">{labels.itemPlural}</h1>
          <p className="text-slate-500 text-sm mt-1">
            {loading
              ? `Carregando ${labels.itemPlural.toLowerCase()}...`
              : isSeguros
              ? `${activeCount} vigentes de ${policies.length} apólices · ${money(totalCommission)} em comissão`
              : `${activeCount} ativos de ${policies.length} pedidos · ${money(totalPremium)} vendidos`}
          </p>
        </div>
        <Button onClick={() => { setForm(emptyForm(defaultProductCode)); setShowForm(true); }}>
          <Plus size={18} /> {isSeguros ? 'Nova apólice' : 'Novo pedido'}
        </Button>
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

      <div className="flex flex-col sm:flex-row gap-3 mb-4">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={18} />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && load()}
            placeholder="Buscar por número ou cliente..."
            className="w-full pl-10 pr-4 py-2 border border-slate-200 rounded-lg text-sm outline-none focus:ring-2 focus:ring-brand-500/20 focus:border-brand-500"
          />
        </div>
        <Select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className="sm:w-52">
          <option value="">Todos os status</option>
          {Object.entries(statusMap).map(([k, v]) => (
            <option key={k} value={k}>{v.label}</option>
          ))}
        </Select>
      </div>

      <Card className="overflow-hidden">
        {loading ? (
          <div className="py-16 flex justify-center text-slate-400"><Loader2 className="animate-spin" /></div>
        ) : policies.length === 0 ? (
          <Empty>{isSeguros ? 'Nenhuma apólice cadastrada.' : 'Nenhum pedido cadastrado.'}</Empty>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="bg-slate-50 text-slate-500 text-left text-xs uppercase tracking-wider">
                  <th className="px-4 py-3 font-semibold">{labels.itemSingular}</th>
                  <th className="px-4 py-3 font-semibold">Cliente</th>
                  <th className="px-4 py-3 font-semibold hidden sm:table-cell">Produto</th>
                  <th className="px-4 py-3 font-semibold hidden md:table-cell">{labels.dealValueLabel}</th>
                  {isSeguros && <th className="px-4 py-3 font-semibold hidden lg:table-cell">Comissão</th>}
                  <th className="px-4 py-3 font-semibold">{labels.renewalSingular}</th>
                  <th className="px-4 py-3 font-semibold">Status</th>
                  {treEnabled && <th className="px-4 py-3 font-semibold">Entrega</th>}
                  <th className="px-4 py-3 font-semibold text-right">Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {policies.map((p) => {
                  const st = statusMap[p.status] || statusMap.ATIVA;
                  const prod = PRODUCTS[p.product];
                  const d = daysUntil(p.endDate);
                  return (
                    <tr key={p.id} className="hover:bg-slate-50/70">
                      <td className="px-4 py-3 font-mono text-xs text-slate-500">{p.number}</td>
                      <td className="px-4 py-3 font-semibold text-slate-800">{p.clientName}</td>
                      <td className="px-4 py-3 hidden sm:table-cell text-slate-600">{prod?.emoji} {prod?.label || p.product}</td>
                      <td className="px-4 py-3 hidden md:table-cell text-slate-600">{money(p.premium)}</td>
                      {isSeguros && <td className="px-4 py-3 hidden lg:table-cell font-semibold text-emerald-600">{money(p.commission)}</td>}
                      <td className="px-4 py-3 text-slate-600">
                        <span className="flex items-center gap-1">
                          <CalendarClock size={13} className="text-slate-400" />
                          {formatDate(p.endDate)}
                          {p.status !== 'CANCELADA' && d <= 30 && (
                            <span className={d <= 0 ? 'text-red-500 text-xs font-bold' : 'text-amber-500 text-xs font-bold'}>
                              ({d <= 0 ? (isSeguros ? 'vencida' : 'vencido') : `${d}d`})
                            </span>
                          )}
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex flex-col items-start gap-1">
                          <Badge color={st.color}>{st.label}</Badge>
                          {!isSeguros && p.stockAlert && (
                            <span className="text-[11px] font-semibold text-amber-700 bg-amber-50 border border-amber-200 rounded px-1.5 py-0.5">
                              {p.stockAlert}
                            </span>
                          )}
                        </div>
                      </td>
                      {treEnabled && (
                        <td className="px-4 py-3">
                          {p.deliveryMode === 'RETIRADA' ? (
                            <Badge color="slate">Retirada</Badge>
                          ) : p.deliverySyncStatus === 'PENDING_SYNC' ? (
                            <Badge color="amber">Aguardando sinc.</Badge>
                          ) : p.deliverySyncStatus === 'ERROR' ? (
                            <Badge color="red">Erro envio</Badge>
                          ) : p.deliveryStatus ? (
                            <Badge color={p.deliveryStatus === 'ENTREGUE' ? 'emerald' : p.deliveryStatus === 'OCORRENCIA' || p.deliveryStatus === 'CANCELADA' ? 'red' : 'blue'}>
                              {DELIVERY_STATUS_LABEL[p.deliveryStatus] || p.deliveryStatus}
                            </Badge>
                          ) : (
                            <span className="text-xs text-slate-400">Não enviado</span>
                          )}
                        </td>
                      )}
                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex items-center justify-end gap-1">
                          {treEnabled && (
                            <button
                              type="button"
                              title="Entrega / TRE Logística"
                              onClick={() => openDelivery(p)}
                              className="p-2 text-slate-400 hover:text-blue-600"
                            >
                              <Truck size={16} />
                            </button>
                          )}
                          <button
                            title={`Anexar/ver PDF (${labels.itemSingular.toLowerCase()})`}
                            onClick={() => openAttachments(p)}
                            className="p-2 text-slate-400 hover:text-brand-600"
                          >
                            <Paperclip size={16} />
                          </button>
                          {p.status !== 'CANCELADA' && (
                            <button
                              type="button"
                              title={`Cancelar ${labels.itemSingular.toLowerCase()}`}
                              onClick={() => { setFeedback(null); setCancelPolicy(p); }}
                              className="p-2 text-slate-400 hover:text-amber-600"
                            >
                              <Ban size={16} />
                            </button>
                          )}
                          <button
                            type="button"
                            title={`Excluir ${labels.itemSingular.toLowerCase()}`}
                            onClick={() => { setFeedback(null); setDeletePolicy(p); }}
                            className="p-2 text-slate-400 hover:text-red-600"
                          >
                            <Trash2 size={16} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Modal
        open={showForm}
        onClose={() => setShowForm(false)}
        title={isSeguros ? 'Nova apólice' : 'Novo pedido'}
        icon={<FileText size={18} className="text-brand-600" />}
      >
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <Field label={isSeguros ? 'Nº da apólice *' : 'Nº do pedido *'}>
              <Input value={form.number} onChange={(e) => setForm({ ...form, number: e.target.value })} required placeholder={isSeguros ? 'PS-2026-00001' : 'PED-2026-00001'} />
            </Field>
            {!isSeguros && (
              <Field label="Quantidade">
                <Input type="number" min="1" step="1" value={form.quantity} onChange={(e) => setForm({ ...form, quantity: e.target.value })} placeholder="Ex.: 100" />
              </Field>
            )}
            <Field label="Cliente *">
              <Select value={form.clientId} onChange={(e) => setForm({ ...form, clientId: e.target.value })} required>
                <option value="">Selecione...</option>
                {clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </Select>
            </Field>
            <Field label="Produto">
              <Select value={form.product} onChange={(e) => setForm({ ...form, product: e.target.value })}>
                {PRODUCT_GROUPS.map((g) => (
                  <optgroup key={g.key} label={g.label}>
                    {g.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                  </optgroup>
                ))}
              </Select>
            </Field>
            <Field label={isSeguros ? 'Seguradora' : 'Fornecedor (opcional)'}>
              <Input
                list="insurers-list"
                placeholder={isSeguros ? 'Digite ou selecione a seguradora' : 'Digite ou selecione o fornecedor'}
                value={form.insurer}
                onChange={(e) => {
                  const name = e.target.value;
                  const pct = isSeguros ? insurerCommissionMap[name] : 0;
                  // Se há comissão padrão e prêmio preenchido, calcula automaticamente
                  if (pct && form.premium) {
                    const calc = (parseFloat(form.premium) * pct) / 100;
                    setForm({ ...form, insurer: name, commission: calc.toFixed(2) });
                  } else {
                    setForm({ ...form, insurer: name });
                  }
                }}
              />
              <datalist id="insurers-list">
                {insurers.map((name) => <option key={name} value={name} />)}
              </datalist>
              {isSeguros && form.insurer && insurerCommissionMap[form.insurer] ? (
                <p className="text-[11px] text-slate-400 mt-1">
                  Comissão padrão: <span className="font-semibold text-emerald-600">{insurerCommissionMap[form.insurer]}%</span> — calculada automaticamente ao preencher o prêmio.
                </p>
              ) : null}
            </Field>
            <Field label={labels.dealValueField}>
              <Input
                type="number" step="0.01"
                value={form.premium}
                onChange={(e) => {
                  const premium = e.target.value;
                  const pct = isSeguros ? insurerCommissionMap[form.insurer] : 0;
                  if (pct && premium) {
                    const calc = (parseFloat(premium) * pct) / 100;
                    setForm({ ...form, premium, commission: calc.toFixed(2) });
                  } else {
                    setForm({ ...form, premium });
                  }
                }}
              />
            </Field>
            {isSeguros && (
              <Field label="Comissão (R$)">
                <Input type="number" step="0.01" value={form.commission} onChange={(e) => setForm({ ...form, commission: e.target.value })} />
              </Field>
            )}
            <Field label="Forma de pagamento">
              <Select value={form.paymentType} onChange={(e) => setForm({ ...form, paymentType: e.target.value })}>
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
                value={form.installments}
                disabled={form.paymentType === 'UNICO'}
                onChange={(e) => setForm({ ...form, installments: e.target.value })}
              />
            </Field>
            <Field label={isSeguros ? 'Início da vigência' : 'Data do pedido'}>
              <Input type="date" value={form.startDate} onChange={(e) => setForm({ ...form, startDate: e.target.value })} />
            </Field>
            <Field label={isSeguros ? 'Renovação (fim) *' : 'Previsão de recompra *'}>
              <Input type="date" value={form.endDate} onChange={(e) => setForm({ ...form, endDate: e.target.value })} required />
            </Field>
          </div>
          {clients.length === 0 && (
            <p className="text-xs text-amber-600 bg-amber-50 rounded-lg px-3 py-2">
              {isSeguros ? 'Cadastre um cliente antes de emitir uma apólice.' : 'Cadastre um cliente antes de registrar um pedido.'}
            </p>
          )}
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={() => setShowForm(false)}>Cancelar</Button>
            <Button type="submit" disabled={saving || clients.length === 0}>
              {saving ? 'Salvando...' : isSeguros ? 'Salvar apólice' : 'Salvar pedido'}
            </Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={!!attachPolicy}
        onClose={() => setAttachPolicy(null)}
        title={attachPolicy ? `Anexos — ${attachPolicy.number}` : 'Anexos'}
        icon={<Paperclip size={18} className="text-brand-600" />}
      >
        <div className="space-y-4">
          <p className="text-sm text-slate-500">
            {isSeguros ? 'Anexe o PDF da apólice ou endossos (até 8 MB por arquivo).' : 'Anexe o PDF do pedido ou orçamento (até 8 MB por arquivo).'}
          </p>

          <label className="flex flex-col items-center justify-center gap-2 border-2 border-dashed border-slate-200 rounded-xl py-6 cursor-pointer hover:border-brand-400 hover:bg-brand-50/40 transition-colors">
            {uploading ? (
              <Loader2 size={22} className="animate-spin text-brand-600" />
            ) : (
              <Upload size={22} className="text-slate-400" />
            )}
            <span className="text-sm text-slate-500">{uploading ? 'Enviando...' : 'Clique para escolher um PDF'}</span>
            <input
              type="file"
              accept="application/pdf"
              className="hidden"
              disabled={uploading}
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) uploadAttachment(f);
                e.target.value = '';
              }}
            />
          </label>

          {attachError && (
            <div className="bg-red-50 border border-red-200 text-red-700 text-sm rounded-lg px-3 py-2">{attachError}</div>
          )}

          {attachLoading ? (
            <div className="py-6 flex justify-center text-slate-400"><Loader2 className="animate-spin" /></div>
          ) : attachments.length === 0 ? (
            <p className="text-sm text-slate-400 text-center py-4">Nenhum arquivo anexado ainda.</p>
          ) : (
            <div className="divide-y divide-slate-100 border border-slate-100 rounded-xl overflow-hidden">
              {attachments.map((att) => (
                <div key={att.id} className="flex items-center gap-3 px-3 py-2.5">
                  <FileText size={18} className="text-red-500 shrink-0" />
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium text-slate-800 truncate">{att.filename}</p>
                    <p className="text-xs text-slate-400">{(att.size / 1024).toFixed(0)} KB · {formatDate(att.createdAt)}</p>
                  </div>
                  <a
                    href={`/api/policies/${attachPolicy?.id}/attachments/${att.id}`}
                    target="_blank"
                    rel="noreferrer"
                    title="Abrir / baixar"
                    className="p-2 text-slate-400 hover:text-brand-600"
                  >
                    <Download size={16} />
                  </a>
                  <button title="Excluir" onClick={() => deleteAttachment(att)} className="p-2 text-slate-400 hover:text-red-600">
                    <Trash2 size={16} />
                  </button>
                </div>
              ))}
            </div>
          )}

          <div className="flex justify-end pt-1">
            <Button type="button" variant="secondary" onClick={() => setAttachPolicy(null)}>Fechar</Button>
          </div>
        </div>
      </Modal>

      <Modal
        open={!!cancelPolicy}
        onClose={() => !cancellingPolicy && setCancelPolicy(null)}
        title={isSeguros ? 'Cancelar apólice' : 'Cancelar pedido'}
        icon={<Ban size={18} className="text-amber-600" />}
        maxWidth="max-w-md"
      >
        {cancelPolicy && (
          <div className="space-y-4">
            <p className="text-sm text-slate-600 leading-relaxed">
              Confirmar cancelamento de <strong className="text-slate-800">{cancelPolicy.number}</strong> ({cancelPolicy.clientName})?
            </p>
            {!isSeguros && (
              <div className="text-xs text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg p-3">
                Se houver estoque reservado para este pedido, a reserva será liberada imediatamente para o saldo disponível.
              </div>
            )}
            <div className="flex justify-end gap-2 pt-1">
              <Button type="button" variant="secondary" disabled={cancellingPolicy} onClick={() => setCancelPolicy(null)}>
                Voltar
              </Button>
              <Button
                type="button"
                variant="danger"
                disabled={cancellingPolicy}
                onClick={async () => {
                  setCancellingPolicy(true);
                  try {
                    const res = await fetch(`/api/policies/${cancelPolicy.id}`, {
                      method: 'PUT',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({ status: 'CANCELADA' }),
                    });
                    const data = await res.json().catch(() => ({}));
                    if (res.ok) {
                      setFeedback({
                        type: 'ok',
                        text: isSeguros
                          ? `Apólice ${cancelPolicy.number} cancelada.`
                          : `Pedido ${cancelPolicy.number} cancelado e reserva liberada.`,
                      });
                      setCancelPolicy(null);
                      await load();
                    } else {
                      setFeedback({ type: 'err', text: data.error || 'Erro ao cancelar.' });
                      setCancelPolicy(null);
                    }
                  } finally {
                    setCancellingPolicy(false);
                  }
                }}
              >
                {cancellingPolicy ? <><Loader2 size={15} className="animate-spin" /> Cancelando...</> : 'Confirmar cancelamento'}
              </Button>
            </div>
          </div>
        )}
      </Modal>

      <Modal
        open={!!deletePolicy}
        onClose={() => !deletingPolicy && setDeletePolicy(null)}
        title={isSeguros ? 'Excluir apólice' : 'Excluir pedido'}
        icon={<Trash2 size={18} className="text-red-600" />}
        maxWidth="max-w-md"
      >
        {deletePolicy && (
          <div className="space-y-4">
            <p className="text-sm text-slate-600 leading-relaxed">
              Tem certeza que deseja excluir {isSeguros ? 'a apólice' : 'o pedido'} <strong className="text-slate-800">{deletePolicy.number}</strong> ({deletePolicy.clientName})?
            </p>
            <div className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg p-3">
              Os boletos vinculados a {isSeguros ? 'esta apólice' : 'este pedido'} também serão excluídos.
            </div>
            <div className="flex justify-end gap-2 pt-1">
              <Button type="button" variant="secondary" disabled={deletingPolicy} onClick={() => setDeletePolicy(null)}>
                Cancelar
              </Button>
              <Button type="button" variant="danger" disabled={deletingPolicy} onClick={confirmDeletePolicy}>
                {deletingPolicy ? <><Loader2 size={15} className="animate-spin" /> Excluindo...</> : isSeguros ? 'Excluir apólice' : 'Excluir pedido'}
              </Button>
            </div>
          </div>
        )}
      </Modal>
      <Modal
        open={!!delivPolicy}
        onClose={() => !delivSaving && setDelivPolicy(null)}
        title={delivPolicy ? `Entrega TRE — ${delivPolicy.number}` : 'Entrega TRE'}
        icon={<Truck size={18} className="text-blue-600" />}
      >
        {delivPolicy && (
          <form onSubmit={submitDelivery} className="space-y-4">
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setDelivForm({ ...delivForm, mode: 'ENTREGA' })}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold ${delivForm.mode === 'ENTREGA' ? 'bg-brand-600 text-white' : 'bg-slate-100 text-slate-600'}`}
              >
                Enviar para entrega (TRE)
              </button>
              <button
                type="button"
                onClick={() => setDelivForm({ ...delivForm, mode: 'RETIRADA' })}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold ${delivForm.mode === 'RETIRADA' ? 'bg-slate-800 text-white' : 'bg-slate-100 text-slate-600'}`}
              >
                Retirada no local
              </button>
            </div>

            {delivForm.mode === 'ENTREGA' && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div className="md:col-span-2">
                  <Field label="Endereço *">
                    <Input value={delivForm.address} onChange={(e) => setDelivForm({ ...delivForm, address: e.target.value })} required />
                  </Field>
                </div>
                <Field label="Cidade *">
                  <Input value={delivForm.city} onChange={(e) => setDelivForm({ ...delivForm, city: e.target.value })} required />
                </Field>
                <div className="grid grid-cols-2 gap-2">
                  <Field label="UF *">
                    <Input maxLength={2} value={delivForm.state} onChange={(e) => setDelivForm({ ...delivForm, state: e.target.value.toUpperCase() })} required />
                  </Field>
                  <Field label="CEP">
                    <Input value={delivForm.zip} onChange={(e) => setDelivForm({ ...delivForm, zip: e.target.value })} />
                  </Field>
                </div>
                <Field label="Data prevista">
                  <Input type="date" value={delivForm.date} onChange={(e) => setDelivForm({ ...delivForm, date: e.target.value })} />
                </Field>
                <Field label="Janela / horário">
                  <Input value={delivForm.window} onChange={(e) => setDelivForm({ ...delivForm, window: e.target.value })} placeholder="Ex.: Manhã" />
                </Field>
                <div className="md:col-span-2">
                  <Field label="Observações">
                    <Input value={delivForm.notes} onChange={(e) => setDelivForm({ ...delivForm, notes: e.target.value })} />
                  </Field>
                </div>
              </div>
            )}

            {delivPolicy.deliverySyncError && (
              <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                {delivPolicy.deliverySyncError}
              </p>
            )}

            {delivEvents.length > 0 && (
              <div className="rounded-xl border border-slate-200 p-3 space-y-1.5">
                <p className="text-xs font-bold text-slate-700">Histórico da entrega</p>
                <div className="divide-y divide-slate-100 text-xs max-h-36 overflow-y-auto">
                  {delivEvents.map((ev) => (
                    <div key={ev.id} className="py-1.5 flex items-center justify-between gap-2">
                      <div>
                        <span className="font-semibold text-slate-800">{DELIVERY_STATUS_LABEL[ev.status] || ev.status}</span>
                        {ev.note && <span className="text-slate-500 ml-1">· {ev.note}</span>}
                        {ev.proofUrl && (
                          <a href={ev.proofUrl} target="_blank" rel="noreferrer" className="text-brand-600 hover:underline ml-2">Canhoto</a>
                        )}
                      </div>
                      <span className="text-slate-400 shrink-0">{formatDate(ev.occurredAt)}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="secondary" onClick={() => setDelivPolicy(null)}>Fechar</Button>
              <Button type="submit" disabled={delivSaving}>
                {delivSaving ? 'Enviando...' : delivForm.mode === 'RETIRADA' ? 'Salvar retirada' : delivPolicy.deliveryStatus ? 'Reenviar ao TRE' : 'Enviar ao TRE'}
              </Button>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
}
