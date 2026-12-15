'use client';

import { useCallback, useEffect, useState } from 'react';
import { CalendarDays, Plus, CheckCircle2, Clock, Home, Trash2, AlertCircle } from 'lucide-react';
import { Card, Badge, Button, Input, Select, Field, Modal, Empty } from '@/components/ui';
import { useAuth, useSegment } from '@/contexts/AuthContext';
import { formatDate } from '@/lib/format';
import { VISIT_OUTCOMES } from '@/lib/constants';

interface VisitRow {
  id: string;
  title: string;
  description?: string | null;
  dueDate: string;
  done: boolean;
  visitOutcome?: string | null;
  propertyId?: string | null;
  property?: { id: string; code: string; title?: string | null; neighborhood: string } | null;
  deal?: { title: string; clientName: string } | null;
  owner?: { id: string; name: string } | null;
}

interface PropertyOpt {
  id: string;
  code: string;
  title?: string | null;
  neighborhood: string;
}

interface DealOpt {
  id: string;
  title: string;
  clientName: string;
}

export default function VisitasPage() {
  const { loading: authLoading } = useAuth();
  const labels = useSegment();
  const allowed = labels.code === 'IMOBILIARIA';

  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<'PENDING' | 'DONE' | 'ALL'>('PENDING');
  const [visits, setVisits] = useState<VisitRow[]>([]);
  const [properties, setProperties] = useState<PropertyOpt[]>([]);
  const [deals, setDeals] = useState<DealOpt[]>([]);
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState({ title: '', dueDate: '', propertyId: '', dealId: '', description: '' });
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [vRes, pRes, dRes] = await Promise.all([
        fetch(`/api/activities?type=VISITA&filter=${filter}`),
        fetch('/api/properties'),
        fetch('/api/deals?status=OPEN'),
      ]);
      const vJson = await vRes.json().catch(() => ({}));
      const pJson = await pRes.json().catch(() => ({}));
      const dJson = await dRes.json().catch(() => ({}));
      setVisits(Array.isArray(vJson.data) ? vJson.data : []);
      setProperties(Array.isArray(pJson.data) ? pJson.data : []);
      setDeals(Array.isArray(dJson.data) ? dJson.data : []);
    } finally {
      setLoading(false);
    }
  }, [filter]);

  useEffect(() => {
    if (authLoading) return;
    if (!allowed) {
      setLoading(false);
      return;
    }
    load();
  }, [authLoading, allowed, load]);

  const createVisit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setFeedback(null);
    try {
      const prop = properties.find((p) => p.id === form.propertyId);
      const title = form.title.trim() || (prop ? `Visita — ${prop.code} (${prop.neighborhood})` : 'Visita ao imóvel');
      const res = await fetch('/api/activities', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          type: 'VISITA',
          title,
          dueDate: form.dueDate,
          propertyId: form.propertyId || null,
          dealId: form.dealId || null,
          description: form.description || null,
        }),
      });
      if (res.ok) {
        setShowForm(false);
        setForm({ title: '', dueDate: '', propertyId: '', dealId: '', description: '' });
        setFeedback({ type: 'ok', text: 'Visita agendada com sucesso.' });
        await load();
      } else {
        const err = await res.json().catch(() => ({}));
        setFeedback({ type: 'err', text: err.error || 'Erro ao agendar visita.' });
      }
    } finally {
      setSaving(false);
    }
  };

  const setOutcome = async (v: VisitRow, visitOutcome: string) => {
    const res = await fetch(`/api/activities/${v.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ done: true, visitOutcome }),
    });
    if (res.ok) {
      setFeedback({ type: 'ok', text: `Resultado registrado: ${VISIT_OUTCOMES[visitOutcome]?.label || visitOutcome}.` });
      await load();
    }
  };

  const removeVisit = async (v: VisitRow) => {
    const res = await fetch(`/api/activities/${v.id}`, { method: 'DELETE' });
    if (res.ok) await load();
  };

  if (!authLoading && !allowed) {
    return (
      <div className="p-5 md:p-8 max-w-4xl mx-auto">
        <Card className="p-8 text-center">
          <CalendarDays size={36} className="mx-auto text-slate-300 mb-3" />
          <h1 className="text-lg font-bold text-slate-800">Visitas</h1>
          <p className="text-sm text-slate-500 mt-1">A agenda de visitas é exclusiva para empresas do ramo Imobiliária.</p>
        </Card>
      </div>
    );
  }

  return (
    <div className="p-5 md:p-8 max-w-5xl mx-auto space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl md:text-3xl font-bold text-slate-800 flex items-center gap-2.5">
            <CalendarDays className="text-brand-600" size={26} /> Visitas
          </h1>
          <p className="text-slate-500 text-sm mt-1">Agenda de visitas a imóveis, resultado e lembretes de retorno.</p>
        </div>
        <Button onClick={() => setShowForm(true)}>
          <Plus size={18} /> Agendar visita
        </Button>
      </div>

      {feedback && (
        <div className={`rounded-xl px-4 py-3 text-sm flex items-center justify-between gap-3 border ${feedback.type === 'ok' ? 'bg-emerald-50 border-emerald-200 text-emerald-800' : 'bg-red-50 border-red-200 text-red-700'}`}>
          <span className="flex items-center gap-2">
            {feedback.type === 'ok' ? <CheckCircle2 size={16} /> : <AlertCircle size={16} />}
            {feedback.text}
          </span>
          <button type="button" onClick={() => setFeedback(null)} className="text-xs opacity-70">Fechar</button>
        </div>
      )}

      <div className="flex gap-2">
        {(['PENDING', 'DONE', 'ALL'] as const).map((f) => (
          <button
            key={f}
            onClick={() => setFilter(f)}
            className={`px-3.5 py-1.5 rounded-xl text-xs font-semibold border transition-colors ${filter === f ? 'bg-brand-600 text-white border-brand-600' : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'}`}
          >
            {f === 'PENDING' ? 'Agendadas' : f === 'DONE' ? 'Realizadas' : 'Todas'}
          </button>
        ))}
      </div>

      {loading ? (
        <div className="space-y-3 animate-pulse">
          {[...Array(3)].map((_, i) => <div key={i} className="h-24 bg-white rounded-2xl border border-slate-200" />)}
        </div>
      ) : visits.length === 0 ? (
        <Empty>Nenhuma visita encontrada neste filtro.</Empty>
      ) : (
        <div className="space-y-3">
          {visits.map((v) => {
            const out = v.visitOutcome ? VISIT_OUTCOMES[v.visitOutcome] : null;
            return (
              <Card key={v.id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="font-bold text-slate-800">{v.title}</h3>
                    {v.done ? <Badge color="emerald">Realizada</Badge> : <Badge color="amber">Agendada</Badge>}
                    {out && <Badge color={out.color as any}>{out.label}</Badge>}
                  </div>
                  <div className="flex flex-wrap items-center gap-3 text-xs text-slate-500">
                    <span className="flex items-center gap-1"><Clock size={13} /> {formatDate(v.dueDate)}</span>
                    {v.property && <span className="flex items-center gap-1"><Home size={13} /> {v.property.code} · {v.property.neighborhood}</span>}
                    {v.deal && <span>Cliente: <strong>{v.deal.clientName}</strong></span>}
                    {v.owner && <span>Corretor: {v.owner.name}</span>}
                  </div>
                  {v.description && <p className="text-xs text-slate-500">{v.description}</p>}
                </div>

                <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                  {!v.done && (
                    <>
                      <button type="button" onClick={() => setOutcome(v, 'GOSTOU')} className="px-2.5 py-1.5 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-700 text-xs font-semibold">
                        Gostou
                      </button>
                      <button type="button" onClick={() => setOutcome(v, 'VAI_PROPOR')} className="px-2.5 py-1.5 rounded-lg bg-amber-50 hover:bg-amber-100 text-amber-700 text-xs font-semibold">
                        Vai propor
                      </button>
                      <button type="button" onClick={() => setOutcome(v, 'NAO_GOSTOU')} className="px-2.5 py-1.5 rounded-lg bg-red-50 hover:bg-red-100 text-red-700 text-xs font-semibold">
                        Não gostou
                      </button>
                    </>
                  )}
                  <button type="button" onClick={() => removeVisit(v)} className="p-2 text-slate-400 hover:text-red-600" title="Excluir">
                    <Trash2 size={15} />
                  </button>
                </div>
              </Card>
            );
          })}
        </div>
      )}

      <Modal open={showForm} onClose={() => !saving && setShowForm(false)} title="Agendar visita">
        <form onSubmit={createVisit} className="space-y-4">
          <Field label="Data e hora *">
            <Input type="datetime-local" value={form.dueDate} onChange={(e) => setForm({ ...form, dueDate: e.target.value })} required />
          </Field>
          <Field label="Imóvel">
            <Select value={form.propertyId} onChange={(e) => setForm({ ...form, propertyId: e.target.value })}>
              <option value="">Selecione um imóvel...</option>
              {properties.map((p) => (
                <option key={p.id} value={p.id}>{p.code} — {p.title || p.neighborhood}</option>
              ))}
            </Select>
          </Field>
          <Field label="Atendimento / Cliente no funil">
            <Select value={form.dealId} onChange={(e) => setForm({ ...form, dealId: e.target.value })}>
              <option value="">Opcional...</option>
              {deals.map((d) => (
                <option key={d.id} value={d.id}>{d.clientName} — {d.title}</option>
              ))}
            </Select>
          </Field>
          <Field label="Título (opcional)">
            <Input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="Visita com cliente..." />
          </Field>
          <Field label="Observações">
            <Input value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} placeholder="Chave na portaria, confirmar 1h antes..." />
          </Field>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={() => setShowForm(false)}>Cancelar</Button>
            <Button type="submit" disabled={saving}>{saving ? 'Salvando...' : 'Agendar visita'}</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
