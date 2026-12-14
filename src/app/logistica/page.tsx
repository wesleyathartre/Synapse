'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { Truck, ExternalLink, RefreshCw, FileCheck2, AlertCircle, CheckCircle2, Clock } from 'lucide-react';
import { Card, Badge, Button, Empty, StatCard } from '@/components/ui';
import { useAuth, useSegment } from '@/contexts/AuthContext';
import { DELIVERY_STATUS_LABEL } from '@/lib/tre';
import { formatDate, money } from '@/lib/format';

interface DeliveryRow {
  id: string;
  number: string;
  clientId: string;
  clientName: string;
  premium: number;
  deliveryMode: string | null;
  deliveryAddress: string | null;
  deliveryCity: string | null;
  deliveryState: string | null;
  deliveryWindow: string | null;
  deliveryDate: string | null;
  deliveryStatus: string | null;
  deliverySyncStatus: string | null;
  deliverySyncError: string | null;
  deliveredAt: string | null;
  treDeliveryId: string | null;
  deliveryEvents: Array<{
    id: string;
    status: string;
    occurredAt: string;
    note: string | null;
    reason: string | null;
    proofUrl: string | null;
  }>;
}

const STATUS_BADGE: Record<string, string> = {
  AGUARDANDO_ROTA: 'amber',
  EM_ROTA: 'blue',
  SAIU_PARA_ENTREGA: 'indigo',
  ENTREGUE: 'emerald',
  ENTREGA_PARCIAL: 'amber',
  OCORRENCIA: 'red',
  CANCELADA: 'slate',
};

export default function LogisticaPage() {
  const { org, loading: authLoading } = useAuth();
  const labels = useSegment();
  const allowed = labels.code === 'INDUSTRIA_DISTRIBUIDORA' && !!org?.treEnabled;

  const [loading, setLoading] = useState(true);
  const [deliveries, setDeliveries] = useState<DeliveryRow[]>([]);
  const [treAppUrl, setTreAppUrl] = useState<string | null>(null);
  const [retryingId, setRetryingId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/logistica');
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        setDeliveries(Array.isArray(data.deliveries) ? data.deliveries : []);
        setTreAppUrl(data.treAppUrl || null);
      } else {
        setDeliveries([]);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (authLoading) return;
    if (!allowed) {
      setLoading(false);
      return;
    }
    load();
  }, [authLoading, allowed, load]);

  const retrySync = async (row: DeliveryRow) => {
    setRetryingId(row.id);
    setFeedback(null);
    try {
      const res = await fetch(`/api/policies/${row.id}/delivery`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: row.deliveryMode || 'ENTREGA' }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.sent) {
        setFeedback({ type: 'ok', text: `Entrega do pedido ${row.number} sincronizada com o TRE.` });
        await load();
      } else {
        setFeedback({ type: 'err', text: data.error || 'O TRE ainda está indisponível. A entrega continua aguardando sincronização.' });
        await load();
      }
    } finally {
      setRetryingId(null);
    }
  };

  const stats = useMemo(() => {
    const active = deliveries.filter((d) => ['AGUARDANDO_ROTA', 'EM_ROTA', 'SAIU_PARA_ENTREGA'].includes(d.deliveryStatus || '')).length;
    const delivered = deliveries.filter((d) => d.deliveryStatus === 'ENTREGUE').length;
    const pendingSync = deliveries.filter((d) => d.deliverySyncStatus === 'PENDING_SYNC' || d.deliverySyncStatus === 'ERROR').length;
    return { total: deliveries.length, active, delivered, pendingSync };
  }, [deliveries]);

  if (!authLoading && !allowed) {
    return (
      <div className="p-5 md:p-8 max-w-4xl mx-auto">
        <Card className="p-8 text-center">
          <Truck size={36} className="mx-auto text-slate-300 mb-3" />
          <h1 className="text-lg font-bold text-slate-800">Módulo Logística</h1>
          <p className="text-sm text-slate-500 mt-1">
            Este módulo não está habilitado para esta empresa.
          </p>
        </Card>
      </div>
    );
  }

  return (
    <div className="p-5 md:p-8 max-w-6xl mx-auto space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl md:text-3xl font-bold text-slate-800 flex items-center gap-2.5">
            <Truck className="text-brand-600" size={26} /> Logística
          </h1>
          <p className="text-slate-500 text-sm mt-1">
            Acompanhamento das entregas enviadas ao TRE Logística e comprovantes de entrega.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="secondary" onClick={load} disabled={loading}>
            <RefreshCw size={15} className={loading ? 'animate-spin' : ''} /> Atualizar
          </Button>
          {treAppUrl ? (
            <a
              href={treAppUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-brand-600 hover:bg-brand-700 text-white text-sm font-semibold transition-colors"
            >
              Abrir TRE Logística <ExternalLink size={15} />
            </a>
          ) : null}
        </div>
      </div>

      {feedback && (
        <div
          className={`rounded-xl px-4 py-3 text-sm flex items-center justify-between gap-3 border ${
            feedback.type === 'ok'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-amber-50 border-amber-200 text-amber-800'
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
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 animate-pulse">
          {[...Array(4)].map((_, i) => (
            <div key={i} className="h-24 rounded-2xl bg-white border border-slate-200" />
          ))}
        </div>
      ) : (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <StatCard label="Pedidos com entrega" value={String(stats.total)} icon={<Truck size={18} />} />
          <StatCard label="Em andamento" value={String(stats.active)} icon={<Clock size={18} />} />
          <StatCard label="Entregues" value={String(stats.delivered)} icon={<FileCheck2 size={18} />} />
          <StatCard label="Aguardando sincronização" value={String(stats.pendingSync)} icon={<AlertCircle size={18} />} />
        </div>
      )}

      <div className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-2.5 text-xs text-slate-600">
        <strong>Regra de estoque na entrega:</strong>{' '}
        <span className="text-emerald-700 font-medium">Entregue</span> baixa o saldo físico e encerra a reserva ·{' '}
        <span className="text-amber-700 font-medium">Entrega parcial</span> baixa somente o entregue (o restante segue reservado até nova entrega ou cancelamento) ·{' '}
        <span className="text-slate-700 font-medium">Ocorrência</span> mantém a reserva / <strong>Cancelada</strong> libera a reserva.
      </div>

      <Card className="overflow-hidden">
        {loading ? (
          <div className="p-6 space-y-3 animate-pulse">
            {[...Array(4)].map((_, i) => (
              <div key={i} className="h-12 bg-slate-100 rounded-xl" />
            ))}
          </div>
        ) : deliveries.length === 0 ? (
          <Empty>
            Nenhuma entrega enviada ainda. Ao fechar um pedido com entrega no Funil ou em Pedidos, ela aparece aqui automaticamente.
          </Empty>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="bg-slate-50 text-slate-500 text-left text-xs uppercase tracking-wider">
                  <th className="px-4 py-3 font-semibold">Pedido</th>
                  <th className="px-4 py-3 font-semibold">Cliente</th>
                  <th className="px-4 py-3 font-semibold">Endereço</th>
                  <th className="px-4 py-3 font-semibold">Valor</th>
                  <th className="px-4 py-3 font-semibold">Status TRE</th>
                  <th className="px-4 py-3 font-semibold">Canhoto</th>
                  <th className="px-4 py-3 font-semibold text-right">Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {deliveries.map((d) => {
                  const proofEv = d.deliveryEvents?.find((ev) => !!ev.proofUrl);
                  const lastEv = d.deliveryEvents?.[0];
                  const isPendingSync = d.deliverySyncStatus === 'PENDING_SYNC' || d.deliverySyncStatus === 'ERROR';
                  const statusLabel = d.deliveryMode === 'RETIRADA'
                    ? 'Retirada no local'
                    : d.deliveryStatus
                      ? (DELIVERY_STATUS_LABEL[d.deliveryStatus] || d.deliveryStatus)
                      : 'Aguardando envio';
                  const badgeColor = d.deliveryMode === 'RETIRADA'
                    ? 'slate'
                    : (STATUS_BADGE[d.deliveryStatus || ''] || 'blue');

                  return (
                    <tr key={d.id} className="hover:bg-slate-50/70">
                      <td className="px-4 py-3 font-mono text-xs text-slate-600">{d.number}</td>
                      <td className="px-4 py-3">
                        <Link href={`/clientes/${d.clientId}`} className="font-semibold text-slate-800 hover:text-brand-600">
                          {d.clientName}
                        </Link>
                        {lastEv?.note && (
                          <p className="text-xs text-slate-400 truncate max-w-xs">{lastEv.note}</p>
                        )}
                      </td>
                      <td className="px-4 py-3 text-slate-600 text-xs">
                        {d.deliveryMode === 'RETIRADA'
                          ? 'Retirada no local'
                          : [d.deliveryAddress, d.deliveryCity && d.deliveryState ? `${d.deliveryCity}/${d.deliveryState}` : ''].filter(Boolean).join(' — ') || '—'}
                      </td>
                      <td className="px-4 py-3 text-slate-700 font-medium">{money(d.premium)}</td>
                      <td className="px-4 py-3">
                        <div className="flex flex-col items-start gap-1">
                          <Badge color={badgeColor}>{statusLabel}</Badge>
                          {isPendingSync && (
                            <Badge color="amber">Aguardando sincronização</Badge>
                          )}
                          {d.deliveredAt && (
                            <span className="text-[11px] text-slate-400">{formatDate(d.deliveredAt)}</span>
                          )}
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        {proofEv?.proofUrl ? (
                          <a
                            href={proofEv.proofUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 text-xs font-semibold text-brand-600 hover:underline"
                          >
                            <FileCheck2 size={14} /> Ver canhoto
                          </a>
                        ) : (
                          <span className="text-xs text-slate-400">—</span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right">
                        {isPendingSync && d.deliveryMode !== 'RETIRADA' ? (
                          <button
                            type="button"
                            disabled={retryingId === d.id}
                            onClick={() => retrySync(d)}
                            className="px-2.5 py-1 rounded-lg bg-amber-50 hover:bg-amber-100 text-amber-800 text-xs font-semibold disabled:opacity-50"
                          >
                            {retryingId === d.id ? 'Reenviando...' : 'Reenviar'}
                          </button>
                        ) : (
                          <Link href={`/clientes/${d.clientId}`} className="text-xs text-slate-500 hover:text-brand-600">
                            Ver cliente
                          </Link>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
