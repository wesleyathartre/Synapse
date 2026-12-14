'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Plus, Search, Users, Phone, Mail, MapPin, FileText, Target, Loader2, Pencil, Trash2, CheckCircle2, AlertCircle } from 'lucide-react';
import { Card, Modal, Field, Input, Textarea, Button, Badge, Empty } from '@/components/ui';
import { useSegment } from '@/contexts/AuthContext';

interface Client {
  id: string;
  name: string;
  email: string | null;
  phone: string;
  cpfCnpj: string | null;
  birthDate?: string | null;
  address?: string | null;
  city: string | null;
  state: string | null;
  notes?: string | null;
  _count?: { deals: number; policies: number };
}

const emptyForm = () => ({
  name: '',
  email: '',
  phone: '',
  cpfCnpj: '',
  birthDate: '',
  address: '',
  city: '',
  state: '',
  notes: '',
});

export default function ClientesPage() {
  const labels = useSegment();
  const isSeguros = labels.code === 'SEGUROS';
  const [clients, setClients] = useState<Client[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [editingClient, setEditingClient] = useState<Client | null>(null);
  const [form, setForm] = useState(emptyForm());
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<Client | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const load = async () => {
    setLoading(true);
    const params = new URLSearchParams();
    if (search) params.set('search', search);
    const res = await fetch(`/api/clients?${params}`);
    const data = await res.json();
    setClients(Array.isArray(data.data) ? data.data : []);
    setLoading(false);
  };

  useEffect(() => {
    load();
  }, []);

  const openCreate = () => {
    setEditingClient(null);
    setForm(emptyForm());
    setFormError('');
    setShowForm(true);
  };

  const openEdit = (c: Client) => {
    setEditingClient(c);
    setForm({
      name: c.name || '',
      email: c.email || '',
      phone: c.phone || '',
      cpfCnpj: c.cpfCnpj || '',
      birthDate: c.birthDate ? String(c.birthDate).slice(0, 10) : '',
      address: c.address || '',
      city: c.city || '',
      state: c.state || '',
      notes: c.notes || '',
    });
    setFormError('');
    setShowForm(true);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setFormError('');
    try {
      const url = editingClient ? `/api/clients/${editingClient.id}` : '/api/clients';
      const method = editingClient ? 'PUT' : 'POST';
      const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(form),
      });
      if (res.ok) {
        setShowForm(false);
        setEditingClient(null);
        setForm(emptyForm());
        setFeedback({
          type: 'ok',
          text: editingClient ? 'Cliente atualizado com sucesso!' : 'Cliente cadastrado com sucesso!',
        });
        load();
      } else {
        const err = await res.json().catch(() => ({}));
        setFormError(err.error || 'Erro ao salvar cliente.');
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
      const res = await fetch(`/api/clients/${deleteTarget.id}`, { method: 'DELETE' });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        setFeedback({ type: 'ok', text: `Cliente "${deleteTarget.name}" excluído.` });
        setDeleteTarget(null);
        await load();
      } else {
        setFeedback({ type: 'err', text: data.error || 'Não foi possível excluir o cliente.' });
        setDeleteTarget(null);
      }
    } catch {
      setFeedback({ type: 'err', text: 'Erro de conexão ao excluir cliente.' });
      setDeleteTarget(null);
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="p-5 md:p-8 max-w-6xl mx-auto">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-5">
        <div>
          <h1 className="text-2xl md:text-3xl font-bold text-slate-800">Clientes</h1>
          <p className="text-slate-500 text-sm mt-1">
            {isSeguros ? 'Sua carteira de segurados.' : 'Sua carteira de clientes.'}
          </p>
        </div>
        <Button onClick={openCreate}>
          <Plus size={18} /> Novo cliente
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

      <div className="relative mb-4">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={18} />
        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && load()}
          placeholder="Buscar por nome, CPF/CNPJ ou cidade..."
          className="w-full pl-10 pr-4 py-2 border border-slate-200 rounded-lg text-sm outline-none focus:ring-2 focus:ring-brand-500/20 focus:border-brand-500"
        />
      </div>

      {loading ? (
        <div className="py-16 flex justify-center text-slate-400"><Loader2 className="animate-spin" /></div>
      ) : clients.length === 0 ? (
        <Card><Empty>Nenhum cliente na carteira ainda.</Empty></Card>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {clients.map((c) => (
            <Card key={c.id} className="p-4 hover:shadow-md transition-shadow">
              <div className="flex items-start justify-between gap-2">
                <Link href={`/clientes/${c.id}`} className="flex items-center gap-3 min-w-0 flex-1">
                  <div className="w-10 h-10 rounded-full bg-brand-100 text-brand-700 flex items-center justify-center font-bold text-sm shrink-0">
                    {c.name.slice(0, 2).toUpperCase()}
                  </div>
                  <div className="min-w-0">
                    <p className="font-semibold text-slate-800 truncate">{c.name}</p>
                    {c.cpfCnpj && <p className="text-xs text-slate-400">{c.cpfCnpj}</p>}
                  </div>
                </Link>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => openEdit(c)}
                    title="Editar cliente"
                    className="p-1.5 rounded-lg text-slate-400 hover:text-brand-600 hover:bg-brand-50 transition-colors"
                  >
                    <Pencil size={15} />
                  </button>
                  <button
                    type="button"
                    onClick={() => { setFeedback(null); setDeleteTarget(c); }}
                    title="Excluir cliente"
                    className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 transition-colors"
                  >
                    <Trash2 size={15} />
                  </button>
                </div>
              </div>
              <Link href={`/clientes/${c.id}`} className="block">
              <div className="mt-3 space-y-1 text-sm text-slate-600">
                <p className="flex items-center gap-1.5"><Phone size={13} className="text-slate-400" />{c.phone}</p>
                {c.email && <p className="flex items-center gap-1.5 truncate"><Mail size={13} className="text-slate-400" />{c.email}</p>}
                {(c.city || c.state) && (
                  <p className="flex items-center gap-1.5"><MapPin size={13} className="text-slate-400" />{[c.city, c.state].filter(Boolean).join('/')}</p>
                )}
              </div>
              <div className="mt-3 pt-3 border-t border-slate-100 flex gap-2">
                <Badge color="brand"><Target size={11} className="inline mr-1" />{c._count?.deals ?? 0} negócios</Badge>
                <Badge color="emerald"><FileText size={11} className="inline mr-1" />{c._count?.policies ?? 0} {labels.itemPlural.toLowerCase()}</Badge>
              </div>
              </Link>
            </Card>
          ))}
        </div>
      )}

      <Modal
        open={showForm}
        onClose={() => !saving && setShowForm(false)}
        title={editingClient ? 'Editar cliente' : 'Novo cliente'}
        icon={<Users size={18} className="text-brand-600" />}
      >
        <form onSubmit={handleSubmit} className="space-y-4">
          {formError && (
            <div className="text-sm text-red-600 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
              {formError}
            </div>
          )}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <Field label="Nome / Razão social *">
              <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required />
            </Field>
            <Field label="CPF / CNPJ">
              <Input value={form.cpfCnpj} onChange={(e) => setForm({ ...form, cpfCnpj: e.target.value })} />
            </Field>
            <Field label="Telefone *">
              <Input value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} required placeholder="(11) 90000-0000" />
            </Field>
            <Field label="E-mail">
              <Input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
            </Field>
            <Field label="Data de nascimento">
              <Input type="date" value={form.birthDate} onChange={(e) => setForm({ ...form, birthDate: e.target.value })} />
            </Field>
            <Field label="Endereço">
              <Input value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} />
            </Field>
            <Field label="Cidade">
              <Input value={form.city} onChange={(e) => setForm({ ...form, city: e.target.value })} />
            </Field>
            <Field label="UF">
              <Input value={form.state} maxLength={2} onChange={(e) => setForm({ ...form, state: e.target.value })} placeholder="SP" />
            </Field>
          </div>
          <Field label="Observações">
            <Textarea rows={3} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
          </Field>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" disabled={saving} onClick={() => setShowForm(false)}>Cancelar</Button>
            <Button type="submit" disabled={saving}>{saving ? 'Salvando...' : editingClient ? 'Salvar alterações' : 'Salvar cliente'}</Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={!!deleteTarget}
        onClose={() => !deleting && setDeleteTarget(null)}
        title="Excluir cliente"
        icon={<Trash2 size={18} className="text-red-600" />}
        maxWidth="max-w-md"
      >
        {deleteTarget && (
          <div className="space-y-4">
            <p className="text-sm text-slate-600 leading-relaxed">
              Tem certeza que deseja excluir o cliente <strong className="text-slate-800">{deleteTarget.name}</strong>?
            </p>
            {(deleteTarget._count?.policies ?? 0) > 0 && (
              <div className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg p-3">
                Este cliente possui {deleteTarget._count?.policies} {labels.itemPlural.toLowerCase()} vinculado(s) e não pode ser excluído.
              </div>
            )}
            <div className="flex justify-end gap-2 pt-1">
              <Button type="button" variant="secondary" disabled={deleting} onClick={() => setDeleteTarget(null)}>
                Cancelar
              </Button>
              <Button type="button" variant="danger" disabled={deleting} onClick={confirmDelete}>
                {deleting ? <><Loader2 size={15} className="animate-spin" /> Excluindo...</> : 'Excluir cliente'}
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
