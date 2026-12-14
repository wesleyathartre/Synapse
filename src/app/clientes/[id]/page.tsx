'use client';

import { useEffect, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import Link from 'next/link';
import {
  ArrowLeft, Phone, Mail, MapPin, User, Target, FileText,
  Receipt, Loader2, CalendarClock, CheckSquare, Clock, CheckCircle2,
  ShieldAlert, Paperclip, Pencil, Trash2, AlertCircle,
} from 'lucide-react';
import { Card, Badge, Empty, Modal, Field, Input, Textarea, Button } from '@/components/ui';
import { money, formatDate } from '@/lib/format';
import { STAGE_MAP, POLICY_STATUS, ACTIVITY_TYPES, CLAIM_STATUS, CLAIM_TYPES } from '@/lib/constants';
import { useProducts } from '@/contexts/ProductsContext';
import { useSegment } from '@/contexts/AuthContext';
import { DELIVERY_STATUS_LABEL } from '@/lib/tre';

const BOLETO_STATUS: Record<string, { label: string; color: any }> = {
  PENDENTE: { label: 'Pendente', color: 'amber' },
  PAGO:     { label: 'Pago',     color: 'emerald' },
  VENCIDO:  { label: 'Vencido',  color: 'red' },
  CANCELADO:{ label: 'Cancelado',color: 'slate' },
};

interface ClientDetail {
  id: string;
  name: string;
  email: string | null;
  phone: string;
  cpfCnpj: string | null;
  birthDate: string | null;
  city: string | null;
  state: string | null;
  address: string | null;
  notes: string | null;
  deals: any[];
  policies: any[];
  boletos: any[];
  activities: any[];
  claims: any[];
}

export default function ClienteDetailPage() {
  const params = useParams();
  const router = useRouter();
  const { map: PRODUCTS } = useProducts();
  const labels = useSegment();
  const isSeguros = labels.code === 'SEGUROS';
  const [client, setClient] = useState<ClientDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [showEdit, setShowEdit] = useState(false);
  const [editForm, setEditForm] = useState({
    name: '',
    cpfCnpj: '',
    phone: '',
    email: '',
    birthDate: '',
    address: '',
    city: '',
    state: '',
    notes: '',
  });
  const [saving, setSaving] = useState(false);
  const [editError, setEditError] = useState('');
  const [showDelete, setShowDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState('');
  const [toast, setToast] = useState('');

  const loadClient = async (id: string) => {
    const r = await fetch(`/api/clients/${id}`);
    const d = r.ok ? await r.json() : null;
    setClient(d);
  };

  useEffect(() => {
    const id = params?.id as string;
    if (!id) return;
    loadClient(id).finally(() => setLoading(false));
  }, [params]);

  const openEdit = () => {
    if (!client) return;
    setEditForm({
      name: client.name || '',
      cpfCnpj: client.cpfCnpj || '',
      phone: client.phone || '',
      email: client.email || '',
      birthDate: client.birthDate ? String(client.birthDate).slice(0, 10) : '',
      address: client.address || '',
      city: client.city || '',
      state: client.state || '',
      notes: client.notes || '',
    });
    setEditError('');
    setShowEdit(true);
  };

  const handleEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!client || saving) return;
    setSaving(true);
    setEditError('');
    try {
      const res = await fetch(`/api/clients/${client.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(editForm),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setEditError(data.error || 'Não foi possível salvar as alterações.');
        return;
      }
      setShowEdit(false);
      setToast('Cadastro do cliente atualizado com sucesso!');
      await loadClient(client.id);
    } catch {
      setEditError('Erro de conexão ao atualizar cliente.');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!client || deleting) return;
    setDeleting(true);
    setDeleteError('');
    try {
      const res = await fetch(`/api/clients/${client.id}`, { method: 'DELETE' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setDeleteError(data.error || 'Não foi possível excluir o cliente.');
        return;
      }
      router.push('/clientes');
    } catch {
      setDeleteError('Erro de conexão ao excluir cliente.');
    } finally {
      setDeleting(false);
    }
  };

  if (loading) {
    return <div className="p-8 flex justify-center text-slate-400"><Loader2 className="animate-spin" /></div>;
  }
  if (!client) {
    return (
      <div className="p-8">
        <p className="text-slate-500">Cliente não encontrado.</p>
        <Link href="/clientes" className="text-brand-600 text-sm">← Voltar</Link>
      </div>
    );
  }

  const totalPremium = client.policies.reduce((a, p) => a + (p.premium || 0), 0);
  const totalCommission = client.policies.reduce((a, p) => a + (p.commission || 0), 0);
  const openBoletos = client.boletos.filter((b) => b.status === 'PENDENTE' || b.status === 'VENCIDO');
  const openBoletosAmount = openBoletos.reduce((a, b) => a + (b.amount || 0), 0);

  return (
    <div className="p-5 md:p-8 max-w-5xl mx-auto pb-24 md:pb-8">
      <div className="flex items-center justify-between gap-3 mb-4">
        <button onClick={() => router.push('/clientes')} className="flex items-center gap-1 text-sm text-slate-500 hover:text-brand-600">
          <ArrowLeft size={16} /> Voltar para clientes
        </button>
        <div className="flex items-center gap-2">
          <Button variant="secondary" onClick={openEdit}>
            <Pencil size={15} /> Editar
          </Button>
          <Button
            variant="danger"
            onClick={() => {
              setDeleteError('');
              setShowDelete(true);
            }}
          >
            <Trash2 size={15} /> Excluir
          </Button>
        </div>
      </div>

      {toast && (
        <div className="mb-4 rounded-xl px-4 py-3 text-sm bg-emerald-50 border border-emerald-200 text-emerald-800 flex items-center justify-between gap-2">
          <span className="flex items-center gap-2">
            <CheckCircle2 size={16} /> {toast}
          </span>
          <button type="button" onClick={() => setToast('')} className="text-xs opacity-70 hover:opacity-100">
            Fechar
          </button>
        </div>
      )}

      {/* Cabeçalho do cliente */}
      <Card className="p-5 mb-6">
        <div className="flex items-start gap-4">
          <div className="w-14 h-14 rounded-full bg-brand-100 text-brand-700 flex items-center justify-center font-bold text-lg shrink-0">
            {client.name.slice(0, 2).toUpperCase()}
          </div>
          <div className="flex-1 min-w-0">
            <h1 className="text-xl md:text-2xl font-bold text-slate-800 flex items-center gap-2">
              <User size={20} className="text-brand-600" /> {client.name}
            </h1>
            {client.cpfCnpj && <p className="text-sm text-slate-400">{client.cpfCnpj}</p>}
            <div className="flex flex-wrap gap-x-4 gap-y-1 mt-2 text-sm text-slate-600">
              <span className="flex items-center gap-1.5"><Phone size={13} className="text-slate-400" />{client.phone}</span>
              {client.email && <span className="flex items-center gap-1.5"><Mail size={13} className="text-slate-400" />{client.email}</span>}
              {(client.city || client.state) && (
                <span className="flex items-center gap-1.5"><MapPin size={13} className="text-slate-400" />{[client.city, client.state].filter(Boolean).join('/')}</span>
              )}
            </div>
          </div>
        </div>
        <div className="grid grid-cols-3 gap-3 mt-5 pt-4 border-t border-slate-100">
          <div>
            <p className="text-xs text-slate-500">{labels.itemPlural}</p>
            <p className="text-lg font-bold text-slate-800">{client.policies.length}</p>
          </div>
          <div>
            <p className="text-xs text-slate-500">{isSeguros ? 'Prêmio total' : 'Valor vendido'}</p>
            <p className="text-lg font-bold text-slate-800">{money(totalPremium)}</p>
          </div>
          <div>
            <p className="text-xs text-slate-500">{isSeguros ? 'Comissão total' : 'A receber'}</p>
            <p className="text-lg font-bold text-emerald-600">
              {money(isSeguros ? totalCommission : openBoletosAmount)}
            </p>
          </div>
        </div>
      </Card>

      {/* Histórico de atividades */}
      {client.activities.length > 0 && (
        <section className="mb-6">
          <h2 className="font-bold text-slate-800 flex items-center gap-2 mb-3">
            <CheckSquare size={16} className="text-brand-600" /> Histórico de atividades
          </h2>
          <Card className="divide-y divide-slate-100">
            {client.activities.map((a) => {
              const type = ACTIVITY_TYPES[a.type] || { label: a.type, icon: 'check-square' };
              return (
                <div key={a.id} className="flex items-center gap-3 px-4 py-3">
                  <div className={`w-8 h-8 rounded-full flex items-center justify-center shrink-0 text-xs font-bold
                    ${a.done ? 'bg-emerald-50 text-emerald-600' : new Date(a.dueDate) < new Date() ? 'bg-red-50 text-red-600' : 'bg-amber-50 text-amber-600'}`}>
                    {a.done ? <CheckCircle2 size={15} /> : <Clock size={15} />}
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className={`text-sm font-medium truncate ${a.done ? 'text-slate-400 line-through' : 'text-slate-800'}`}>
                      {a.title}
                    </p>
                    <p className="text-xs text-slate-400 flex items-center gap-1">
                      {type.label} · <CalendarClock size={11} /> {formatDate(a.dueDate)}
                      {a.done && a.doneAt && ` · concluída em ${formatDate(a.doneAt)}`}
                    </p>
                  </div>
                  {!a.done && new Date(a.dueDate) < new Date() && (
                    <Badge color="red">Atrasada</Badge>
                  )}
                  {a.done && <Badge color="emerald">Concluída</Badge>}
                </div>
              );
            })}
          </Card>
        </section>
      )}

      {/* Vendas / oportunidades */}
      <section className="mb-6">
        <h2 className="font-bold text-slate-800 flex items-center gap-2 mb-3"><Target size={16} className="text-brand-600" /> Vendas no funil</h2>
        {client.deals.length === 0 ? (
          <Card><Empty>Nenhuma oportunidade para este cliente.</Empty></Card>
        ) : (
          <Card className="divide-y divide-slate-100">
            {client.deals.map((d) => {
              const st = STAGE_MAP[d.stage] || { label: d.stage, color: '#94a3b8' };
              const prod = PRODUCTS[d.product];
              return (
                <div key={d.id} className="flex items-center gap-3 px-4 py-3">
                  <div className="flex-1 min-w-0">
                    <p className="font-medium text-slate-800 truncate">{prod?.emoji} {prod?.label || d.product}</p>
                    <p className="text-xs text-slate-400">
                      {isSeguros
                        ? `Comissão ${money(d.commission)} · Prêmio ${money(d.premium)}`
                        : `Valor ${money(d.premium)}`}
                    </p>
                  </div>
                  <span className="text-xs font-semibold px-2 py-1 rounded-full" style={{ background: `${st.color}1a`, color: st.color }}>
                    {d.status === 'WON' ? 'Ganho' : st.label}
                  </span>
                </div>
              );
            })}
          </Card>
        )}
      </section>

      {/* Apólices / Pedidos */}
      <section className="mb-6">
        <h2 className="font-bold text-slate-800 flex items-center gap-2 mb-3"><FileText size={16} className="text-brand-600" /> {labels.itemPlural}</h2>
        {client.policies.length === 0 ? (
          <Card><Empty>{isSeguros ? 'Nenhuma apólice cadastrada.' : 'Nenhum pedido cadastrado.'}</Empty></Card>
        ) : (
          <Card className="divide-y divide-slate-100">
            {client.policies.map((p) => {
              const st = POLICY_STATUS[p.status] || POLICY_STATUS.ATIVA;
              const prod = PRODUCTS[p.product];
              const lastEv = Array.isArray(p.deliveryEvents) ? p.deliveryEvents[0] : null;
              const delivLabel = p.deliveryStatus ? (DELIVERY_STATUS_LABEL[p.deliveryStatus] || p.deliveryStatus) : null;
              return (
                <div key={p.id} className="flex flex-col gap-1.5 px-4 py-3">
                  <div className="flex items-center gap-3">
                    <div className="flex-1 min-w-0">
                      <p className="font-medium text-slate-800 truncate">
                        {prod?.emoji} {prod?.label || p.product} <span className="text-slate-400 font-mono text-xs">· {p.number}</span>
                        {p._count?.attachments > 0 && (
                          <span className="inline-flex items-center gap-0.5 text-slate-400 text-xs ml-1" title="PDF anexado">
                            <Paperclip size={11} /> {p._count.attachments}
                          </span>
                        )}
                      </p>
                      <p className="text-xs text-slate-400 flex items-center gap-1">
                        {p.insurer || (isSeguros ? 'Sem seguradora' : 'Direto / fábrica')} · <CalendarClock size={11} />{' '}
                        {isSeguros ? `renova ${formatDate(p.endDate)} · comissão ${money(p.commission)}` : `recompra ${formatDate(p.endDate)} · ${money(p.premium)}`}
                      </p>
                    </div>
                    <Badge color={st.color}>{st.label}</Badge>
                  </div>
                  {!isSeguros && (delivLabel || p.deliverySyncStatus === 'PENDING_SYNC' || lastEv) && (
                    <div className="flex flex-wrap items-center gap-2 text-xs pl-1">
                      {delivLabel && (
                        <Badge color={p.deliveryStatus === 'ENTREGUE' ? 'emerald' : p.deliveryStatus === 'OCORRENCIA' || p.deliveryStatus === 'CANCELADA' ? 'red' : 'blue'}>
                          Entrega: {delivLabel}
                        </Badge>
                      )}
                      {p.deliverySyncStatus === 'PENDING_SYNC' && (
                        <Badge color="amber">Aguardando sincronização TRE</Badge>
                      )}
                      {lastEv?.note && <span className="text-slate-500">{lastEv.note}</span>}
                      {lastEv?.proofUrl && (
                        <a
                          href={lastEv.proofUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="text-brand-600 hover:underline font-medium"
                        >
                          Ver canhoto
                        </a>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </Card>
        )}
      </section>

      {/* Sinistros (apenas SEGUROS) */}
      {labels.hasClaims && client.claims && client.claims.length > 0 && (
        <section className="mb-6">
          <h2 className="font-bold text-slate-800 flex items-center gap-2 mb-3">
            <ShieldAlert size={16} className="text-brand-600" /> Sinistros
          </h2>
          <Card className="divide-y divide-slate-100">
            {client.claims.map((c) => {
              const st = CLAIM_STATUS[c.status] || CLAIM_STATUS.ABERTO;
              const tp = CLAIM_TYPES[c.type] || CLAIM_TYPES.OUTRO;
              return (
                <div key={c.id} className="flex items-center gap-3 px-4 py-3">
                  <div className="flex-1 min-w-0">
                    <p className="font-medium text-slate-800 truncate">
                      {tp.label}
                      {c.number && <span className="text-slate-400 font-mono text-xs font-normal"> · {c.number}</span>}
                    </p>
                    <p className="text-xs text-slate-400 flex items-center gap-1">
                      {c.policyNumber && <span>Apólice {c.policyNumber} · </span>}
                      <CalendarClock size={11} /> {formatDate(c.incidentDate)}
                      {c.amount > 0 && <span> · {money(c.amount)}</span>}
                    </p>
                  </div>
                  <Badge color={st.color}>{st.label}</Badge>
                </div>
              );
            })}
          </Card>
        </section>
      )}

      {/* Boletos */}
      <section>
        <h2 className="font-bold text-slate-800 flex items-center gap-2 mb-3">
          <Receipt size={16} className="text-brand-600" /> Boletos {openBoletos.length > 0 && <Badge color="amber">{openBoletos.length} em aberto</Badge>}
        </h2>
        {client.boletos.length === 0 ? (
          <Card><Empty>Nenhum boleto para este cliente.</Empty></Card>
        ) : (
          <Card className="divide-y divide-slate-100">
            {client.boletos.map((b) => {
              const st = BOLETO_STATUS[b.status] || BOLETO_STATUS.PENDENTE;
              return (
                <div key={b.id} className="flex items-center gap-3 px-4 py-3">
                  <div className="flex-1 min-w-0">
                    <p className="font-medium text-slate-800 truncate">{b.description}</p>
                    <p className="text-xs text-slate-400 flex items-center gap-1"><CalendarClock size={11} /> vence {formatDate(b.dueDate)}</p>
                  </div>
                  <span className="text-sm font-bold text-slate-800">{money(b.amount)}</span>
                  <Badge color={st.color}>{st.label}</Badge>
                </div>
              );
            })}
          </Card>
        )}
      </section>

      <Modal open={showEdit} onClose={() => !saving && setShowEdit(false)} title="Editar cliente" icon={<Pencil size={18} className="text-brand-600" />}>
        <form onSubmit={handleEdit} className="space-y-4">
          {editError && (
            <div className="text-sm text-red-600 bg-red-50 border border-red-200 rounded-lg px-3 py-2 flex items-center gap-2">
              <AlertCircle size={16} /> {editError}
            </div>
          )}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <Field label="Nome / Razão social *">
              <Input value={editForm.name} onChange={(e) => setEditForm({ ...editForm, name: e.target.value })} required />
            </Field>
            <Field label="CPF / CNPJ">
              <Input value={editForm.cpfCnpj} onChange={(e) => setEditForm({ ...editForm, cpfCnpj: e.target.value })} />
            </Field>
            <Field label="Telefone *">
              <Input value={editForm.phone} onChange={(e) => setEditForm({ ...editForm, phone: e.target.value })} required />
            </Field>
            <Field label="E-mail">
              <Input type="email" value={editForm.email} onChange={(e) => setEditForm({ ...editForm, email: e.target.value })} />
            </Field>
            <Field label="Data de nascimento">
              <Input type="date" value={editForm.birthDate} onChange={(e) => setEditForm({ ...editForm, birthDate: e.target.value })} />
            </Field>
            <Field label="Endereço">
              <Input value={editForm.address} onChange={(e) => setEditForm({ ...editForm, address: e.target.value })} />
            </Field>
            <Field label="Cidade">
              <Input value={editForm.city} onChange={(e) => setEditForm({ ...editForm, city: e.target.value })} />
            </Field>
            <Field label="UF">
              <Input value={editForm.state} maxLength={2} onChange={(e) => setEditForm({ ...editForm, state: e.target.value })} placeholder="SP" />
            </Field>
          </div>
          <Field label="Observações">
            <Textarea rows={3} value={editForm.notes} onChange={(e) => setEditForm({ ...editForm, notes: e.target.value })} />
          </Field>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" disabled={saving} onClick={() => setShowEdit(false)}>Cancelar</Button>
            <Button type="submit" disabled={saving}>{saving ? 'Salvando...' : 'Salvar alterações'}</Button>
          </div>
        </form>
      </Modal>

      <Modal open={showDelete} onClose={() => !deleting && setShowDelete(false)} title="Excluir cliente" icon={<Trash2 size={18} className="text-red-600" />} maxWidth="max-w-md">
        <div className="space-y-4">
          <p className="text-sm text-slate-600 leading-relaxed">
            Tem certeza que deseja excluir <strong className="text-slate-800">{client.name}</strong>?
          </p>
          {(client.policies.length > 0 || client.boletos.length > 0 || (client.claims?.length ?? 0) > 0) && (
            <div className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg p-3">
              Este cliente possui {labels.itemPlural.toLowerCase()}, boletos{labels.hasClaims ? ' ou sinistros' : ''} vinculados. Por segurança fiscal e de histórico, clientes com contratos/títulos não podem ser removidos.
            </div>
          )}
          {deleteError && (
            <div className="text-sm text-red-600 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
              {deleteError}
            </div>
          )}
          <div className="flex justify-end gap-2 pt-1">
            <Button type="button" variant="secondary" disabled={deleting} onClick={() => setShowDelete(false)}>Cancelar</Button>
            <Button type="button" variant="danger" disabled={deleting} onClick={handleDelete}>
              {deleting ? <><Loader2 size={15} className="animate-spin" /> Excluindo...</> : 'Confirmar exclusão'}
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
