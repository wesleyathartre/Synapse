'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Home, Plus, Search, Pencil, Trash2, MapPin, BedDouble, Bath, Car, Maximize2, CheckCircle2, AlertCircle } from 'lucide-react';
import { Card, Badge, Button, Input, Select, Field, Modal, Empty, StatCard } from '@/components/ui';
import { useAuth, useSegment } from '@/contexts/AuthContext';
import { money } from '@/lib/format';
import { PROPERTY_TYPES, PROPERTY_PURPOSES, PROPERTY_STATUS } from '@/lib/constants';

interface PropertyRow {
  id: string;
  code: string;
  title?: string | null;
  type: string;
  purpose: string;
  neighborhood: string;
  city: string;
  price: number;
  bedrooms?: number | null;
  bathrooms?: number | null;
  parkingSpaces?: number | null;
  areaM2?: number | null;
  status: string;
  ownerClientId?: string | null;
  ownerClient?: { id: string; name: string; phone: string } | null;
  photoUrl?: string | null;
  notes?: string | null;
}

interface ClientOpt {
  id: string;
  name: string;
  phone: string;
}

const emptyForm = {
  code: '',
  title: '',
  type: 'APARTAMENTO',
  purpose: 'VENDA',
  neighborhood: '',
  city: '',
  price: '',
  bedrooms: '',
  bathrooms: '',
  parkingSpaces: '',
  areaM2: '',
  status: 'DISPONIVEL',
  ownerClientId: '',
  photoUrl: '',
  notes: '',
};

export default function ImoveisPage() {
  const { loading: authLoading } = useAuth();
  const labels = useSegment();
  const allowed = labels.code === 'IMOBILIARIA';

  const [loading, setLoading] = useState(true);
  const [properties, setProperties] = useState<PropertyRow[]>([]);
  const [clients, setClients] = useState<ClientOpt[]>([]);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [purposeFilter, setPurposeFilter] = useState('');

  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState<PropertyRow | null>(null);
  const [form, setForm] = useState(emptyForm);
  const [saving, setSaving] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<PropertyRow | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (search.trim()) qs.set('search', search.trim());
      if (statusFilter) qs.set('status', statusFilter);
      if (purposeFilter) qs.set('purpose', purposeFilter);

      const [pRes, cRes] = await Promise.all([
        fetch(`/api/properties?${qs.toString()}`),
        fetch('/api/clients'),
      ]);
      const pJson = await pRes.json().catch(() => ({}));
      const cJson = await cRes.json().catch(() => ({}));
      setProperties(Array.isArray(pJson.data) ? pJson.data : []);
      setClients(Array.isArray(cJson.data) ? cJson.data : []);
    } finally {
      setLoading(false);
    }
  }, [search, statusFilter, purposeFilter]);

  useEffect(() => {
    if (authLoading) return;
    if (!allowed) {
      setLoading(false);
      return;
    }
    load();
  }, [authLoading, allowed, load]);

  const stats = useMemo(() => {
    const avail = properties.filter((p) => p.status === 'DISPONIVEL').length;
    const venda = properties.filter((p) => p.purpose === 'VENDA' || p.purpose === 'AMBOS').length;
    const locacao = properties.filter((p) => p.purpose === 'LOCACAO' || p.purpose === 'AMBOS').length;
    return { total: properties.length, avail, venda, locacao };
  }, [properties]);

  const openNew = () => {
    setEditing(null);
    setForm(emptyForm);
    setShowForm(true);
  };

  const openEdit = (p: PropertyRow) => {
    setEditing(p);
    setForm({
      code: p.code,
      title: p.title || '',
      type: p.type,
      purpose: p.purpose,
      neighborhood: p.neighborhood,
      city: p.city || '',
      price: String(p.price || ''),
      bedrooms: p.bedrooms != null ? String(p.bedrooms) : '',
      bathrooms: p.bathrooms != null ? String(p.bathrooms) : '',
      parkingSpaces: p.parkingSpaces != null ? String(p.parkingSpaces) : '',
      areaM2: p.areaM2 != null ? String(p.areaM2) : '',
      status: p.status,
      ownerClientId: p.ownerClientId || '',
      photoUrl: p.photoUrl || '',
      notes: p.notes || '',
    });
    setShowForm(true);
  };

  const submitForm = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setFeedback(null);
    try {
      const url = editing ? `/api/properties/${editing.id}` : '/api/properties';
      const res = await fetch(url, {
        method: editing ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(form),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback({ type: 'err', text: data.error || 'Erro ao salvar imóvel.' });
        return;
      }
      setShowForm(false);
      setFeedback({ type: 'ok', text: editing ? `Imóvel ${editing.code} atualizado.` : `Imóvel ${data.property?.code} cadastrado.` });
      await load();
    } finally {
      setSaving(false);
    }
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    setSaving(true);
    setFeedback(null);
    try {
      const res = await fetch(`/api/properties/${deleteTarget.id}`, { method: 'DELETE' });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        setFeedback({ type: 'ok', text: `Imóvel ${deleteTarget.code} excluído.` });
        setDeleteTarget(null);
        await load();
      } else {
        setFeedback({ type: 'err', text: data.error || 'Não foi possível excluir este imóvel.' });
        setDeleteTarget(null);
      }
    } finally {
      setSaving(false);
    }
  };

  if (!authLoading && !allowed) {
    return (
      <div className="p-5 md:p-8 max-w-4xl mx-auto">
        <Card className="p-8 text-center">
          <Home size={36} className="mx-auto text-slate-300 mb-3" />
          <h1 className="text-lg font-bold text-slate-800">Imóveis</h1>
          <p className="text-sm text-slate-500 mt-1">O catálogo de imóveis é exclusivo para empresas do ramo Imobiliária.</p>
        </Card>
      </div>
    );
  }

  return (
    <div className="p-5 md:p-8 max-w-6xl mx-auto space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl md:text-3xl font-bold text-slate-800 flex items-center gap-2.5">
            <Home className="text-brand-600" size={26} /> Imóveis
          </h1>
          <p className="text-slate-500 text-sm mt-1">
            Carteira de imóveis para venda e locação vinculada aos proprietários.
          </p>
        </div>
        <Button onClick={openNew}>
          <Plus size={18} /> Novo imóvel
        </Button>
      </div>

      {feedback && (
        <div
          className={`rounded-xl px-4 py-3 text-sm flex items-center justify-between gap-3 border ${
            feedback.type === 'ok'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-red-50 border-red-200 text-red-700'
          }`}
        >
          <span className="flex items-center gap-2">
            {feedback.type === 'ok' ? <CheckCircle2 size={16} /> : <AlertCircle size={16} />}
            {feedback.text}
          </span>
          <button type="button" onClick={() => setFeedback(null)} className="text-xs opacity-70 hover:opacity-100">Fechar</button>
        </div>
      )}

      {loading ? (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 animate-pulse">
          {[...Array(4)].map((_, i) => <div key={i} className="h-24 rounded-2xl bg-white border border-slate-200" />)}
        </div>
      ) : (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <StatCard label="Total na carteira" value={String(stats.total)} icon={<Home size={18} />} />
          <StatCard label="Disponíveis" value={String(stats.avail)} accent="emerald" icon={<CheckCircle2 size={18} />} />
          <StatCard label="Para venda" value={String(stats.venda)} accent="brand" icon={<Home size={18} />} />
          <StatCard label="Para locação" value={String(stats.locacao)} accent="violet" icon={<Home size={18} />} />
        </div>
      )}

      <div className="flex flex-wrap gap-3">
        <div className="relative flex-1 min-w-[220px] max-w-sm">
          <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <Input className="pl-9" placeholder="Buscar por código, bairro ou cidade..." value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        <Select value={purposeFilter} onChange={(e) => setPurposeFilter(e.target.value)} className="w-40">
          <option value="">Todas finalidades</option>
          {Object.entries(PROPERTY_PURPOSES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </Select>
        <Select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className="w-40">
          <option value="">Todos status</option>
          {Object.entries(PROPERTY_STATUS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
        </Select>
      </div>

      {loading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 animate-pulse">
          {[...Array(3)].map((_, i) => <div key={i} className="h-44 rounded-2xl bg-white border border-slate-200" />)}
        </div>
      ) : properties.length === 0 ? (
        <Empty>Nenhum imóvel cadastrado ainda. Clique em &ldquo;Novo imóvel&rdquo; para começar.</Empty>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {properties.map((p) => {
            const st = PROPERTY_STATUS[p.status] || PROPERTY_STATUS.DISPONIVEL;
            return (
              <Card key={p.id} className="p-4 flex flex-col justify-between gap-3">
                <div className="space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <span className="text-xs font-mono font-bold text-brand-700">{p.code}</span>
                      <h3 className="font-bold text-slate-800 text-base leading-snug">
                        {p.title || `${PROPERTY_TYPES[p.type] || p.type} — ${p.neighborhood}`}
                      </h3>
                    </div>
                    <Badge color={st.color as any}>{st.label}</Badge>
                  </div>

                  <div className="flex items-center gap-1.5 text-xs text-slate-500">
                    <MapPin size={14} className="shrink-0" />
                    <span>{p.neighborhood}{p.city ? `, ${p.city}` : ''} · {PROPERTY_PURPOSES[p.purpose] || p.purpose}</span>
                  </div>

                  <p className="text-lg font-extrabold text-slate-900">{money(p.price)}</p>

                  <div className="flex flex-wrap gap-3 text-xs text-slate-600">
                    {p.bedrooms != null && <span className="flex items-center gap-1"><BedDouble size={13} /> {p.bedrooms} qts</span>}
                    {p.bathrooms != null && <span className="flex items-center gap-1"><Bath size={13} /> {p.bathrooms} ban</span>}
                    {p.parkingSpaces != null && <span className="flex items-center gap-1"><Car size={13} /> {p.parkingSpaces} vag</span>}
                    {p.areaM2 != null && <span className="flex items-center gap-1"><Maximize2 size={13} /> {p.areaM2} m²</span>}
                  </div>

                  {p.ownerClient && (
                    <p className="text-xs text-slate-500">
                      Proprietário: <strong className="text-slate-700">{p.ownerClient.name}</strong>
                    </p>
                  )}
                  {p.photoUrl && (
                    <a href={p.photoUrl} target="_blank" rel="noreferrer" className="inline-block text-xs text-brand-600 hover:underline">
                      Ver fotos / anúncio ↗
                    </a>
                  )}
                </div>

                <div className="flex items-center justify-end gap-1 pt-2 border-t border-slate-100">
                  <button type="button" onClick={() => openEdit(p)} className="p-2 text-slate-400 hover:text-brand-600" title="Editar">
                    <Pencil size={15} />
                  </button>
                  <button type="button" onClick={() => setDeleteTarget(p)} className="p-2 text-slate-400 hover:text-red-600" title="Excluir">
                    <Trash2 size={15} />
                  </button>
                </div>
              </Card>
            );
          })}
        </div>
      )}

      <Modal open={showForm} onClose={() => !saving && setShowForm(false)} title={editing ? `Editar ${editing.code}` : 'Novo imóvel'}>
        <form onSubmit={submitForm} className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <Field label="Código (opcional, gera automático)">
              <Input value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value })} placeholder="Ex.: IMV-0001" disabled={!!editing} />
            </Field>
            <Field label="Título curto (opcional)">
              <Input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="Ex.: Apto 2 quartos Centro" />
            </Field>
            <Field label="Tipo *">
              <Select value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value })}>
                {Object.entries(PROPERTY_TYPES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </Select>
            </Field>
            <Field label="Finalidade *">
              <Select value={form.purpose} onChange={(e) => setForm({ ...form, purpose: e.target.value })}>
                {Object.entries(PROPERTY_PURPOSES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </Select>
            </Field>
            <Field label="Bairro *">
              <Input value={form.neighborhood} onChange={(e) => setForm({ ...form, neighborhood: e.target.value })} required placeholder="Ex.: Centro" />
            </Field>
            <Field label="Cidade">
              <Input value={form.city} onChange={(e) => setForm({ ...form, city: e.target.value })} placeholder="Ex.: Campinas" />
            </Field>
            <Field label="Valor (R$) *">
              <Input type="number" step="0.01" min="0" value={form.price} onChange={(e) => setForm({ ...form, price: e.target.value })} required placeholder="350000" />
            </Field>
            <Field label="Status">
              <Select value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })}>
                {Object.entries(PROPERTY_STATUS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
              </Select>
            </Field>
          </div>

          <div className="grid grid-cols-4 gap-2">
            <Field label="Quartos"><Input type="number" min="0" value={form.bedrooms} onChange={(e) => setForm({ ...form, bedrooms: e.target.value })} /></Field>
            <Field label="Banheiros"><Input type="number" min="0" value={form.bathrooms} onChange={(e) => setForm({ ...form, bathrooms: e.target.value })} /></Field>
            <Field label="Vagas"><Input type="number" min="0" value={form.parkingSpaces} onChange={(e) => setForm({ ...form, parkingSpaces: e.target.value })} /></Field>
            <Field label="Área (m²)"><Input type="number" step="0.1" min="0" value={form.areaM2} onChange={(e) => setForm({ ...form, areaM2: e.target.value })} /></Field>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <Field label="Proprietário (cliente)">
              <Select value={form.ownerClientId} onChange={(e) => setForm({ ...form, ownerClientId: e.target.value })}>
                <option value="">Sem vínculo</option>
                {clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </Select>
            </Field>
            <Field label="Link de fotos / anúncio">
              <Input value={form.photoUrl} onChange={(e) => setForm({ ...form, photoUrl: e.target.value })} placeholder="https://..." />
            </Field>
          </div>

          <Field label="Observações">
            <Input value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} placeholder="Condomínio, IPTU, detalhes..." />
          </Field>

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={() => setShowForm(false)}>Cancelar</Button>
            <Button type="submit" disabled={saving}>{saving ? 'Salvando...' : 'Salvar imóvel'}</Button>
          </div>
        </form>
      </Modal>

      <Modal open={!!deleteTarget} onClose={() => !saving && setDeleteTarget(null)} title="Excluir imóvel" maxWidth="max-w-md">
        {deleteTarget && (
          <div className="space-y-4">
            <p className="text-sm text-slate-600">
              Excluir o imóvel <strong>{deleteTarget.code}</strong> ({deleteTarget.neighborhood})?
            </p>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="secondary" onClick={() => setDeleteTarget(null)}>Cancelar</Button>
              <Button type="button" variant="danger" disabled={saving} onClick={confirmDelete}>
                {saving ? 'Excluindo...' : 'Excluir'}
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
