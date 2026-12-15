'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Plus, Search, UserPlus, ArrowRightCircle, Phone, Mail, Loader2, CheckCircle2, AlertCircle, Pencil, Trash2, MessageSquareText } from 'lucide-react';
import { Card, Modal, Field, Input, Select, Textarea, Button, Badge, Empty } from '@/components/ui';
import { WhatsAppOrderModal } from '@/components/WhatsAppOrderModal';
import { formatDate, money } from '@/lib/format';
import { LEAD_STATUS, LEAD_SOURCES, LEAD_TEMP, PROPERTY_TYPES } from '@/lib/constants';
import { useProducts } from '@/contexts/ProductsContext';
import { useSegment } from '@/contexts/AuthContext';

interface Lead {
  id: string;
  name: string;
  email: string | null;
  phone: string;
  source: string;
  interest: string;
  status: string;
  temp: string;
  notes?: string | null;
  budget?: number | null;
  desiredNeighborhood?: string | null;
  desiredPropertyType?: string | null;
  desiredBedrooms?: number | null;
  createdAt: string;
}

const emptyForm = (defaultInterest = 'AUTO') => ({
  name: '',
  email: '',
  phone: '',
  source: 'SITE',
  interest: defaultInterest,
  temp: 'MORNO',
  status: 'NOVO',
  notes: '',
  budget: '',
  desiredNeighborhood: '',
  desiredPropertyType: '',
  desiredBedrooms: '',
});

export default function LeadsPage() {
  const { map: PRODUCTS, groups: PRODUCT_GROUPS, defaultProductCode } = useProducts();
  const labels = useSegment();
  const isImob = labels.code === 'IMOBILIARIA';
  const [leads, setLeads] = useState<Lead[]>([]);
  const [availProps, setAvailProps] = useState<Array<{ id: string; type: string; neighborhood: string; price: number; bedrooms?: number | null }>>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [editingLead, setEditingLead] = useState<Lead | null>(null);
  const [form, setForm] = useState(() => emptyForm(defaultProductCode));
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState('');
  const [convertTarget, setConvertTarget] = useState<Lead | null>(null);
  const [convertValue, setConvertValue] = useState('');
  const [converting, setConverting] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<Lead | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [showWaModal, setShowWaModal] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string; clientId?: string } | null>(null);

  const load = async () => {
    setLoading(true);
    const params = new URLSearchParams();
    if (search) params.set('search', search);
    if (statusFilter) params.set('status', statusFilter);
    const res = await fetch(`/api/leads?${params}`);
    const data = await res.json();
    setLeads(Array.isArray(data.data) ? data.data : []);
    if (isImob) {
      const pRes = await fetch('/api/properties?status=DISPONIVEL');
      const pJson = await pRes.json().catch(() => ({}));
      setAvailProps(Array.isArray(pJson.data) ? pJson.data : []);
    }
    setLoading(false);
  };

  useEffect(() => {
    load();
  }, [statusFilter]);

  const openCreate = () => {
    setEditingLead(null);
    setForm(emptyForm(defaultProductCode));
    setFormError('');
    setShowForm(true);
  };

  const openEdit = (lead: Lead) => {
    setEditingLead(lead);
    setForm({
      name: lead.name,
      email: lead.email || '',
      phone: lead.phone,
      source: lead.source,
      interest: lead.interest,
      temp: lead.temp,
      status: lead.status,
      notes: lead.notes || '',
      budget: lead.budget != null ? String(lead.budget) : '',
      desiredNeighborhood: lead.desiredNeighborhood || '',
      desiredPropertyType: lead.desiredPropertyType || '',
      desiredBedrooms: lead.desiredBedrooms != null ? String(lead.desiredBedrooms) : '',
    });
    setFormError('');
    setShowForm(true);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setFormError('');
    try {
      const url = editingLead ? `/api/leads/${editingLead.id}` : '/api/leads';
      const method = editingLead ? 'PUT' : 'POST';
      const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(form),
      });
      if (res.ok) {
        setShowForm(false);
        setEditingLead(null);
        setForm(emptyForm(defaultProductCode));
        setFeedback({
          type: 'ok',
          text: editingLead ? 'Lead atualizado com sucesso!' : 'Lead cadastrado com sucesso!',
        });
        load();
      } else {
        const err = await res.json().catch(() => ({}));
        setFormError(err.error || 'Erro ao salvar lead.');
      }
    } catch {
      setFormError('Erro de conexão ao salvar.');
    } finally {
      setSaving(false);
    }
  };

  const confirmDelete = async () => {
    if (!deleteTarget || deleting) return;
    setDeleting(true);
    setFeedback(null);
    try {
      const res = await fetch(`/api/leads/${deleteTarget.id}`, { method: 'DELETE' });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        setFeedback({ type: 'ok', text: `Lead "${deleteTarget.name}" excluído.` });
        setDeleteTarget(null);
        await load();
      } else {
        setFeedback({ type: 'err', text: data.error || 'Não foi possível excluir o lead.' });
        setDeleteTarget(null);
      }
    } catch {
      setFeedback({ type: 'err', text: 'Erro de conexão ao excluir lead.' });
    } finally {
      setDeleting(false);
    }
  };

  const confirmConvert = async () => {
    if (!convertTarget || converting) return;
    setConverting(true);
    setFeedback(null);
    try {
      const res = await fetch(`/api/leads/${convertTarget.id}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          premium: convertValue || 0,
          value: convertValue || 0,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        const msg = data.reusedClient
          ? `Lead "${convertTarget.name}" vinculado ao cliente existente e oportunidade criada no funil!`
          : `Lead "${convertTarget.name}" convertido em cliente e oportunidade criada no funil!`;
        setFeedback({ type: 'ok', text: msg, clientId: data.client?.id });
        setConvertTarget(null);
        await load();
      } else {
        setFeedback({ type: 'err', text: data.error || 'Erro ao converter lead.' });
        setConvertTarget(null);
        if (res.status === 409) await load();
      }
    } catch {
      setFeedback({ type: 'err', text: 'Erro de conexão ao converter lead.' });
    } finally {
      setConverting(false);
    }
  };

  return (
    <div className="p-5 md:p-8 max-w-6xl mx-auto">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-5">
        <div>
          <h1 className="text-2xl md:text-3xl font-bold text-slate-800">Leads</h1>
          <p className="text-slate-500 text-sm mt-1">Contatos no topo do funil aguardando qualificação.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button id="btn-wa-leads" variant="secondary" onClick={() => setShowWaModal(true)}>
            <MessageSquareText size={18} className="text-emerald-600" /> {labels.whatsappCtaLabel}
          </Button>
          <Button onClick={openCreate}>
            <Plus size={18} /> Novo lead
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
          <div className="flex items-center gap-3 shrink-0">
            {feedback.clientId && (
              <Link href={`/clientes/${feedback.clientId}`} className="font-semibold underline hover:no-underline">
                Ver cliente
              </Link>
            )}
            {feedback.type === 'ok' && (
              <Link href="/funil" className="font-semibold underline hover:no-underline">
                Abrir funil
              </Link>
            )}
            <button type="button" onClick={() => setFeedback(null)} className="text-xs opacity-70 hover:opacity-100">
              Fechar
            </button>
          </div>
        </div>
      )}

      {/* Filtros */}
      <div className="flex flex-col sm:flex-row gap-3 mb-4">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={18} />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && load()}
            placeholder="Buscar por nome, telefone ou e-mail..."
            className="w-full pl-10 pr-4 py-2 border border-slate-200 rounded-lg text-sm outline-none focus:ring-2 focus:ring-brand-500/20 focus:border-brand-500"
          />
        </div>
        <Select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className="sm:w-52">
          <option value="">Todos os status</option>
          {Object.entries(LEAD_STATUS).map(([k, v]) => (
            <option key={k} value={k}>{v.label}</option>
          ))}
        </Select>
      </div>

      <Card className="overflow-hidden">
        {loading ? (
          <div className="py-16 flex justify-center text-slate-400"><Loader2 className="animate-spin" /></div>
        ) : leads.length === 0 ? (
          <Empty>Nenhum lead encontrado. Clique em “Novo lead” para começar.</Empty>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="bg-slate-50 text-slate-500 text-left text-xs uppercase tracking-wider">
                  <th className="px-4 py-3 font-semibold">Nome</th>
                  <th className="px-4 py-3 font-semibold hidden md:table-cell">Contato</th>
                  <th className="px-4 py-3 font-semibold">Interesse</th>
                  <th className="px-4 py-3 font-semibold hidden sm:table-cell">Origem</th>
                  <th className="px-4 py-3 font-semibold">Temp.</th>
                  <th className="px-4 py-3 font-semibold">Status</th>
                  <th className="px-4 py-3 font-semibold text-right">Ação</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {leads.map((lead) => {
                  const st = LEAD_STATUS[lead.status] || LEAD_STATUS.NOVO;
                  const tp = LEAD_TEMP[lead.temp] || LEAD_TEMP.MORNO;
                  const prod = PRODUCTS[lead.interest];
                  const displayPhone = lead.phone.startsWith('site:')
                    ? 'Chat do site (aguardando telefone)'
                    : lead.phone;
                  return (
                    <tr key={lead.id} className="hover:bg-slate-50/70">
                      <td className="px-4 py-3">
                        <p className="font-semibold text-slate-800">{lead.name}</p>
                        <p className="text-xs text-slate-400 md:hidden">{displayPhone}</p>
                        {isImob && (lead.desiredNeighborhood || lead.budget || lead.desiredPropertyType) && (
                          <p className="text-[11px] text-slate-500 mt-0.5">
                            {[
                              lead.desiredPropertyType ? (PROPERTY_TYPES[lead.desiredPropertyType] || lead.desiredPropertyType) : null,
                              lead.desiredNeighborhood,
                              lead.desiredBedrooms ? `${lead.desiredBedrooms}+ qts` : null,
                              lead.budget ? `até ${money(lead.budget)}` : null,
                            ].filter(Boolean).join(' · ')}
                            {(() => {
                              const matches = availProps.filter((p) =>
                                (!lead.desiredPropertyType || p.type === lead.desiredPropertyType) &&
                                (!lead.desiredNeighborhood || p.neighborhood.toLowerCase().includes(lead.desiredNeighborhood.toLowerCase())) &&
                                (!lead.budget || p.price <= lead.budget * 1.1) &&
                                (!lead.desiredBedrooms || (p.bedrooms || 0) >= lead.desiredBedrooms),
                              ).length;
                              return matches > 0 ? ` · ${matches} imóvel(is) compatível(is)` : '';
                            })()}
                          </p>
                        )}
                      </td>
                      <td className="px-4 py-3 hidden md:table-cell text-slate-600">
                        <span className="flex items-center gap-1"><Phone size={12} className="text-slate-400" />{displayPhone}</span>
                        {lead.email && <span className="flex items-center gap-1 text-xs text-slate-400 mt-0.5"><Mail size={11} />{lead.email}</span>}
                      </td>
                      <td className="px-4 py-3 text-slate-600">{prod?.emoji} {prod?.label || lead.interest}</td>
                      <td className="px-4 py-3 hidden sm:table-cell text-slate-500">{LEAD_SOURCES[lead.source] || lead.source}</td>
                      <td className="px-4 py-3"><Badge color={tp.color}>{tp.label}</Badge></td>
                      <td className="px-4 py-3"><Badge color={st.color}>{st.label}</Badge></td>
                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex items-center justify-end gap-2">
                          {lead.status !== 'CONVERTIDO' ? (
                            <button
                              type="button"
                              onClick={() => { setFeedback(null); setConvertValue(''); setConvertTarget(lead); }}
                              title="Converter em cliente + oportunidade"
                              className="inline-flex items-center gap-1 text-xs font-semibold text-brand-600 hover:text-brand-700"
                            >
                              <ArrowRightCircle size={16} /> Converter
                            </button>
                          ) : (
                            <span className="text-xs text-emerald-600 font-semibold">✓ Convertido</span>
                          )}
                          <button
                            type="button"
                            onClick={() => openEdit(lead)}
                            title="Editar lead"
                            className="p-1.5 rounded-lg text-slate-400 hover:text-brand-600 hover:bg-brand-50 transition-colors"
                          >
                            <Pencil size={15} />
                          </button>
                          <button
                            type="button"
                            onClick={() => { setFeedback(null); setDeleteTarget(lead); }}
                            title="Excluir lead"
                            className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 transition-colors"
                          >
                            <Trash2 size={15} />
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
        onClose={() => !saving && setShowForm(false)}
        title={editingLead ? 'Editar lead' : 'Novo lead'}
        icon={<UserPlus size={18} className="text-brand-600" />}
      >
        <form onSubmit={handleSubmit} className="space-y-4">
          {formError && (
            <div className="text-sm text-red-600 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
              {formError}
            </div>
          )}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <Field label="Nome *">
              <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required />
            </Field>
            <Field label="Telefone *">
              <Input value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} required placeholder="(11) 90000-0000" />
            </Field>
            <Field label="E-mail">
              <Input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
            </Field>
            <Field label="Produto de interesse">
              <Select value={form.interest} onChange={(e) => setForm({ ...form, interest: e.target.value })}>
                {PRODUCT_GROUPS.map((g) => (
                  <optgroup key={g.key} label={g.label}>
                    {g.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                  </optgroup>
                ))}
              </Select>
            </Field>
            <Field label="Origem">
              <Select value={form.source} onChange={(e) => setForm({ ...form, source: e.target.value })}>
                {Object.entries(LEAD_SOURCES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </Select>
            </Field>
            <Field label="Temperatura">
              <Select value={form.temp} onChange={(e) => setForm({ ...form, temp: e.target.value })}>
                {Object.entries(LEAD_TEMP).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
              </Select>
            </Field>
            {editingLead && (
              <Field label="Status">
                <Select value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })}>
                  {Object.entries(LEAD_STATUS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
                </Select>
              </Field>
            )}
          </div>
          {isImob && (
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3 p-3 bg-slate-50 rounded-xl border border-slate-200">
              <Field label="Orçamento (R$)">
                <Input type="number" min="0" value={form.budget} onChange={(e) => setForm({ ...form, budget: e.target.value })} placeholder="400000" />
              </Field>
              <Field label="Bairro desejado">
                <Input value={form.desiredNeighborhood} onChange={(e) => setForm({ ...form, desiredNeighborhood: e.target.value })} placeholder="Centro" />
              </Field>
              <Field label="Tipo de imóvel">
                <Select value={form.desiredPropertyType} onChange={(e) => setForm({ ...form, desiredPropertyType: e.target.value })}>
                  <option value="">Qualquer</option>
                  {Object.entries(PROPERTY_TYPES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </Select>
              </Field>
              <Field label="Quartos mín.">
                <Input type="number" min="0" value={form.desiredBedrooms} onChange={(e) => setForm({ ...form, desiredBedrooms: e.target.value })} placeholder="2" />
              </Field>
            </div>
          )}
          <Field label="Observações">
            <Textarea rows={3} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
          </Field>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" disabled={saving} onClick={() => setShowForm(false)}>Cancelar</Button>
            <Button type="submit" disabled={saving}>{saving ? 'Salvando...' : editingLead ? 'Salvar alterações' : 'Salvar lead'}</Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={!!convertTarget}
        onClose={() => !converting && setConvertTarget(null)}
        title="Converter lead em cliente"
        icon={<ArrowRightCircle size={18} className="text-brand-600" />}
        maxWidth="max-w-md"
      >
        {convertTarget && (
          <div className="space-y-4">
            <p className="text-sm text-slate-600 leading-relaxed">
              Deseja converter <strong className="text-slate-800">{convertTarget.name}</strong> ({convertTarget.phone})?
            </p>
            <ul className="text-xs text-slate-500 space-y-1 bg-slate-50 border border-slate-200 rounded-lg p-3">
              <li>• Cria o cadastro de cliente (ou vincula se já existir na carteira).</li>
              <li>• Abre uma oportunidade na etapa <strong>Novo</strong> do funil de vendas.</li>
              <li>• Marca este lead como <strong>Convertido</strong> para evitar duplicidade.</li>
            </ul>
            <Field label={`${labels.dealValueField} (opcional)`}>
              <Input
                type="number"
                step="0.01"
                min="0"
                value={convertValue}
                onChange={(e) => setConvertValue(e.target.value)}
                placeholder="0,00 — pode preencher ou ajustar no funil"
              />
            </Field>
            <div className="flex justify-end gap-2 pt-1">
              <Button type="button" variant="secondary" disabled={converting} onClick={() => setConvertTarget(null)}>
                Cancelar
              </Button>
              <Button type="button" disabled={converting} onClick={confirmConvert}>
                {converting ? <><Loader2 size={15} className="animate-spin" /> Convertendo...</> : 'Confirmar conversão'}
              </Button>
            </div>
          </div>
        )}
      </Modal>

      <Modal
        open={!!deleteTarget}
        onClose={() => !deleting && setDeleteTarget(null)}
        title="Excluir lead"
        icon={<Trash2 size={18} className="text-red-600" />}
        maxWidth="max-w-md"
      >
        {deleteTarget && (
          <div className="space-y-4">
            <p className="text-sm text-slate-600 leading-relaxed">
              Tem certeza que deseja excluir o lead <strong className="text-slate-800">{deleteTarget.name}</strong> ({deleteTarget.phone})? Essa ação não pode ser desfeita.
            </p>
            <div className="flex justify-end gap-2 pt-1">
              <Button type="button" variant="secondary" disabled={deleting} onClick={() => setDeleteTarget(null)}>
                Cancelar
              </Button>
              <Button type="button" variant="danger" disabled={deleting} onClick={confirmDelete}>
                {deleting ? <><Loader2 size={15} className="animate-spin" /> Excluindo...</> : 'Excluir lead'}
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
              : `Oportunidade "${res.deal.title}" criada no funil para "${res.client.name}"!`,
            clientId: res.client.id,
          });
          await load();
        }}
      />
    </div>
  );
}
